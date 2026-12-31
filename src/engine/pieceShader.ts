import {
  Buffer,
  BufferUsage,
  Geometry,
  GlProgram,
  Shader,
  type Texture,
} from 'pixi.js';
import type { MaskSpriteFrame } from '../types/puzzle';

const PIECE_VERTEX_GLSL = `
attribute vec2 aPosition;
attribute vec2 aUV;
attribute vec2 aPhotoUV;

varying vec2 vMaskUV;
varying vec2 vPhotoUV;
varying vec4 vColor;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform vec4 uWorldColorAlpha;
uniform mat3 uTransformMatrix;
uniform vec4 uColor;

void main() {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vMaskUV = aUV;
  vPhotoUV = aPhotoUV;
  vColor = uColor * uWorldColorAlpha;
}
`;

const PIECE_FRAGMENT_GLSL = `
precision highp float;

varying vec2 vMaskUV;
varying vec2 vPhotoUV;
varying vec4 vColor;

uniform sampler2D uPhotoTexture;
uniform sampler2D uMaskTexture;
uniform vec2 uPhotoTexelSize;

void main() {
  vec4 mask = texture2D(uMaskTexture, vMaskUV);
  float alpha = mask.a;
  if (alpha < 0.004) discard;

  // Sample the 100% native full-resolution photo directly on the GPU with 5-tap
  // Contrast-Adaptive Sharpening (CAS) so 400-800 piece puzzles stay crisp when zoomed in
  // while backing off at extreme edges to prevent ringing or haloing.
  vec2 puv = clamp(vPhotoUV, vec2(0.0002), vec2(0.9998));
  vec4 centerSample = texture2D(uPhotoTexture, puv);
  vec3 c = centerSample.rgb / max(centerSample.a, 0.004);

  vec2 d = uPhotoTexelSize;
  vec3 n = texture2D(uPhotoTexture, clamp(puv + vec2(0.0, -d.y), vec2(0.0002), vec2(0.9998))).rgb;
  vec3 s = texture2D(uPhotoTexture, clamp(puv + vec2(0.0,  d.y), vec2(0.0002), vec2(0.9998))).rgb;
  vec3 e = texture2D(uPhotoTexture, clamp(puv + vec2( d.x, 0.0), vec2(0.0002), vec2(0.9998))).rgb;
  vec3 w = texture2D(uPhotoTexture, clamp(puv + vec2(-d.x, 0.0), vec2(0.0002), vec2(0.9998))).rgb;

  vec3 minRgb = min(c, min(min(n, s), min(e, w)));
  vec3 maxRgb = max(c, max(max(n, s), max(e, w)));
  vec3 amp = clamp(min(minRgb, 1.0 - maxRgb) / max(maxRgb, vec3(0.001)), 0.0, 1.0);
  vec3 wSharp = -0.145 * sqrt(amp);
  vec3 photoRgb = clamp((c + (n + s + e + w) * wSharp) / (1.0 + 4.0 * wSharp), 0.0, 1.0);

  // Un-premultiply orthogonal bevel channels (R=highlight, G=shadow, B=die-cut crease)
  float invA = 1.0 / max(alpha, 0.004);
  float highlight = clamp(mask.r * invA, 0.0, 1.0);
  float shadow    = clamp(mask.g * invA, 0.0, 1.0);
  float crease    = clamp(mask.b * invA, 0.0, 1.0);

  // Crisp sculpted cardboard bevel lighting layered cleanly over full-res pixels
  vec3 lit = mix(photoRgb, vec3(1.0, 0.988, 0.96), highlight * 0.30);
  lit = mix(lit, vec3(0.06, 0.047, 0.039), shadow * 0.28);
  lit = mix(lit, vec3(0.08, 0.07, 0.063), crease * 0.22);

  // Output premultiplied RGBA for standard PixiJS NORMAL blending
  float outA = alpha * vColor.a;
  gl_FragColor = vec4(lit * vColor.rgb * outA, outA);
}
`;

let sharedPieceProgram: GlProgram | null = null;

export function getSharedPieceGlProgram(): GlProgram {
  if (!sharedPieceProgram) {
    sharedPieceProgram = GlProgram.from({
      name: 'tessera-fullres-piece-cas',
      vertex: PIECE_VERTEX_GLSL,
      fragment: PIECE_FRAGMENT_GLSL,
    });
  }
  return sharedPieceProgram;
}

/**
 * Creates a PixiJS v8 dual-texture Shader bound to the full-resolution source photo
 * texture and one Mask+Bevel atlas texture (shared across all pieces on that atlas).
 */
export function createFullResPieceShader(
  photoTexture: Texture,
  maskAtlasTexture: Texture
): Shader {
  const texW = Math.max(1, photoTexture.source.pixelWidth || photoTexture.width || 1024);
  const texH = Math.max(1, photoTexture.source.pixelHeight || photoTexture.height || 1024);
  return new Shader({
    glProgram: getSharedPieceGlProgram(),
    resources: {
      uPhotoTexture: photoTexture.source,
      uMaskTexture: maskAtlasTexture.source,
      pieceUniforms: {
        uPhotoTexelSize: {
          value: new Float32Array([1 / texW, 1 / texH]),
          type: 'vec2<f32>',
        },
      },
    },
  });
}

/**
 * Builds a centered 4-vertex quad Geometry for a single jigsaw piece in exact logical
 * world coordinates, carrying both mask atlas UVs (`aUV`) and continuous full-res photo UVs (`aPhotoUV`).
 */
export function createPieceQuadGeometry(
  frame: MaskSpriteFrame,
  maskAtlasSize: number
): Geometry {
  const { localLeft: l, localTop: t, localRight: r, localBottom: b } = frame;
  const invAtlas = 1 / maskAtlasSize;
  const mu0 = frame.x * invAtlas;
  const mv0 = frame.y * invAtlas;
  const mu1 = (frame.x + frame.w) * invAtlas;
  const mv1 = (frame.y + frame.h) * invAtlas;

  const { photoU0: pu0, photoV0: pv0, photoU1: pu1, photoV1: pv1 } = frame;

  const positions = new Float32Array([
    l, t,
    r, t,
    r, b,
    l, b,
  ]);
  const maskUvs = new Float32Array([
    mu0, mv0,
    mu1, mv0,
    mu1, mv1,
    mu0, mv1,
  ]);
  const photoUvs = new Float32Array([
    pu0, pv0,
    pu1, pv0,
    pu1, pv1,
    pu0, pv1,
  ]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);

  return new Geometry({
    attributes: {
      aPosition: {
        buffer: new Buffer({ data: positions, usage: BufferUsage.VERTEX }),
        format: 'float32x2',
        stride: 8,
        offset: 0,
      },
      aUV: {
        buffer: new Buffer({ data: maskUvs, usage: BufferUsage.VERTEX }),
        format: 'float32x2',
        stride: 8,
        offset: 0,
      },
      aPhotoUV: {
        buffer: new Buffer({ data: photoUvs, usage: BufferUsage.VERTEX }),
        format: 'float32x2',
        stride: 8,
        offset: 0,
      },
    },
    indexBuffer: new Buffer({ data: indices, usage: BufferUsage.INDEX }),
  });
}
