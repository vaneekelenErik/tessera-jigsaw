import {
  Bookmark,
  Cloud,
  Compass,
  CornerUpLeft,
  Droplet,
  Feather,
  Flame,
  Flower2,
  Frame,
  Grid2x2,
  Layers,
  Leaf,
  Mountain,
  Sparkles,
  Star,
  Sun,
  Tag,
  Waves,
} from 'lucide-react';

export const TRAY_ICON_IDS = [
  'tag',
  'star',
  'bookmark',
  'sun',
  'waves',
  'leaf',
  'mountain',
  'cloud',
  'flower',
  'droplet',
  'flame',
  'compass',
  'feather',
  'grid',
] as const;

export const CUSTOM_TRAY_SWATCHES = [
  '#c96a4a', // Terracotta
  '#d49a45', // Ochre Gold
  '#5d8a75', // Sage Pine
  '#4d7ea8', // Cerulean
  '#7c6d92', // Slate Plum
  '#b86b77', // Dusty Rose
  '#548c91', // Lagoon Teal
  '#8c7a6b', // Warm Umber
];

interface TrayIconProps {
  iconId: string;
  size?: number;
  className?: string;
}

/**
 * WCAG 1.4.1 non-color icon pairing for every puzzle tray swatch.
 */
export function TrayIcon({ iconId, size = 14, className }: TrayIconProps) {
  const props = { size, strokeWidth: 2, className, 'aria-hidden': true as const };

  switch (iconId) {
    case 'corner-frame':
      return <CornerUpLeft {...props} />;
    case 'border-frame':
      return <Frame {...props} />;
    case 'sparkles':
      return <Sparkles {...props} />;
    case 'layers':
      return <Layers {...props} />;
    case 'sun':
      return <Sun {...props} />;
    case 'waves':
      return <Waves {...props} />;
    case 'leaf':
      return <Leaf {...props} />;
    case 'mountain':
      return <Mountain {...props} />;
    case 'cloud':
      return <Cloud {...props} />;
    case 'flower':
      return <Flower2 {...props} />;
    case 'droplet':
      return <Droplet {...props} />;
    case 'flame':
      return <Flame {...props} />;
    case 'compass':
      return <Compass {...props} />;
    case 'feather':
      return <Feather {...props} />;
    case 'star':
      return <Star {...props} />;
    case 'bookmark':
      return <Bookmark {...props} />;
    case 'grid':
      return <Grid2x2 {...props} />;
    case 'tag':
    default:
      return <Tag {...props} />;
  }
}
