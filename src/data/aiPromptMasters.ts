import type { ComplexityTier, WasgijTwistType } from '../types/puzzle';

export type AiStyleMasterId = 'wimmelbilder' | 'painterly_oil' | 'isometric_diorama' | 'editorial_photo';

export interface AiStyleMaster {
  id: AiStyleMasterId;
  promptBlock: string;
}

export const AI_STYLE_MASTERS: readonly AiStyleMaster[] = [
  {
    id: 'wimmelbilder',
    promptBlock:
      'Hand-drawn ink and watercolor bustling comic illustration, crisp black outlines, dozens of quirky mini-stories happening simultaneously, flat bright daylight, zero depth-of-field blur.',
  },
  {
    id: 'painterly_oil',
    promptBlock:
      'Rich impasto oil painting with visible brushwork, warm golden-hour lighting, vibrant pigments, detailed foliage and architecture, crisp focus across the entire canvas.',
  },
  {
    id: 'isometric_diorama',
    promptBlock:
      'Isometric tilt-shift miniature diorama, hyper-detailed handcrafted clay and wood textures, warm studio lighting, packed with tiny colorful props and rooms.',
  },
  {
    id: 'editorial_photo',
    promptBlock:
      'Ultra-sharp 35mm architectural/travel photograph, deep depth of field (f/11, sharp front to back), rich natural textures, balanced daylight, zero bokeh or motion blur.',
  },
];

export const AI_COMPLEXITY_PROMPT_BLOCKS: Record<ComplexityTier, string> = {
  relaxing:
    'Compose with 6-8 clearly distinct, vibrant color zones and bold, recognizable objects. Bright even lighting, sharp focus edge-to-edge, distinct textures in every quadrant, and clear outlines separating subjects.',
  balanced:
    'Dense, richly detailed scene with layered foreground, midground, and background elements. Natural color harmony with abundant small recognizable props, architectural details, and varied surface textures throughout.',
  challenging:
    'Intricate, tightly packed composition with repeating organic or geometric motifs, a cohesive analogous color palette (3-4 closely related hues), fine-grain textures, and subtle tonal shifts across the frame.',
  brutal:
    'Ultra-complex visual labyrinth using a near-monochromatic color palette with micro-variations in shade. Dense, overlapping repeating patterns, intricate symmetry, and minimal distinct landmarks; razor-sharp focus throughout.',
};

export const WASGIJ_TWIST_MODES: readonly WasgijTwistType[] = ['mystery', 'original', 'destiny'];

export const SURPRISE_STUDIO_PROMPTS = {
  en: [
    'A sunlit Dutch flower market along a historic canal with floating barges',
    'A cozy rooftop greenhouse bakery overflowing with croissants, herbs, and curious cats',
    'A whimsical treehouse library connected by rope bridges in an autumn forest',
    'A vibrant Mediterranean cliffside harbor at golden hour with painted fishing boats',
    'An eccentric clockmaker’s workshop filled with brass gears, owls, and tiny ladders',
  ],
  nl: [
    'Een zonnige Hollandse bloemenmarkt langs een gracht met kleurrijke bootjes',
    'Een knusse daktuin-bakkerij vol croissants, kruiden en nieuwsgierige katten',
    'Een sprookjesachtige boomhut-bibliotheek met touwbruggen in een herfstbos',
    'Een levendige Mediterrane haven bij zonsondergang met beschilderde bootjes',
    'De werkplaats van een klokkenmaker vol messing tandwielen, uilen en ladders',
  ],
} as const;

export const SURPRISE_WASGIJ_PROMPTS = {
  en: [
    'A chaotic Sunday brunch at a canal-side café with a clumsy waiter and a mischievous dog',
    'A crowded museum gallery where everyone is gasping at something just behind the camera',
    'A sleepy village bakery opening its doors on the morning of the annual pie competition',
    'A packed beach boardwalk right as a gust of wind lifts ten colorful parasols at once',
  ],
  nl: [
    'Een drukke zondagsbrunch aan de gracht met een klunzige ober en een ondeugende teckel',
    'Een volle museumzaal waar iedereen vol verbazing recht vooruit staart',
    'Een dorpsbakkerij vlak voor de jaarlijkse taartenwedstrijd begint',
    'Een zonnige boulevard op het moment dat een windvlaag tien parasols optilt',
  ],
} as const;
