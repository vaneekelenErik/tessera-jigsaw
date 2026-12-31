import type { ComplexityTier, ImageBankCategory, WasgijTwistType } from '../types/puzzle';

export interface ImageBankItem {
  id: string;
  imageUrl: string;
  thumbUrl: string;
  complexityTier: ComplexityTier;
  category: ImageBankCategory;
  recommendedPieces: number;
  title: { en: string; nl: string };
  subtitle: { en: string; nl: string };
}

export interface DailyFeaturedWasgijItem {
  id: string;
  twistType: WasgijTwistType;
  clueUrl: string;
  clueThumbUrl: string;
  solutionUrl: string;
  recommendedPieces: number;
  title: { en: string; nl: string };
  boxTagline: { en: string; nl: string };
  hintsLeaflet: {
    en: [string, string, string];
    nl: [string, string, string];
  };
}

export const COMPLEXITY_TIERS: readonly ComplexityTier[] = [
  'relaxing',
  'balanced',
  'challenging',
  'brutal',
];

export const IMAGE_BANK_CATEGORIES: readonly ImageBankCategory[] = [
  'villages',
  'nature',
  'comics',
  'patterns',
];

export const RECOMMENDED_PIECES_BY_COMPLEXITY: Record<ComplexityTier, number> = {
  relaxing: 50,
  balanced: 100,
  challenging: 200,
  brutal: 300,
};

export const IMAGE_BANK_CATALOG: readonly ImageBankItem[] = [
  // ===========================================================================
  // RELAXING (8 puzzles — bold color zones, crisp landmarks, joyful sorting)
  // ===========================================================================
  {
    id: 'relaxing-villages-1',
    imageUrl: '/image-bank/relaxing-villages-1.webp',
    thumbUrl: '/image-bank/thumbs/relaxing-villages-1.webp',
    complexityTier: 'relaxing',
    category: 'villages',
    recommendedPieces: 50,
    title: { en: 'Sunlit Canal Gables', nl: 'Zonnige grachtenpanden' },
    subtitle: { en: 'Colorful Dutch houses & flower bridge', nl: 'Kleurrijke gevels & bloemenbrug' },
  },
  {
    id: 'relaxing-villages-2',
    imageUrl: '/image-bank/relaxing-villages-2.webp',
    thumbUrl: '/image-bank/thumbs/relaxing-villages-2.webp',
    complexityTier: 'relaxing',
    category: 'villages',
    recommendedPieces: 50,
    title: { en: 'Lemon Piazza Bakery', nl: 'Citroenplein bakkerij' },
    subtitle: { en: 'Terracotta roofs & cobalt doors', nl: 'Terracotta daken & blauwe deuren' },
  },
  {
    id: 'relaxing-nature-1',
    imageUrl: '/image-bank/relaxing-nature-1.webp',
    thumbUrl: '/image-bank/thumbs/relaxing-nature-1.webp',
    complexityTier: 'relaxing',
    category: 'nature',
    recommendedPieces: 50,
    title: { en: 'Lotus & Koi Pond', nl: 'Lotus- & koivijver' },
    subtitle: { en: 'Pink blossoms, lily pads & footbridge', nl: 'Roze lotussen, lelies & bruggetje' },
  },
  {
    id: 'relaxing-nature-2',
    imageUrl: '/image-bank/relaxing-nature-2.webp',
    thumbUrl: '/image-bank/thumbs/relaxing-nature-2.webp',
    complexityTier: 'relaxing',
    category: 'nature',
    recommendedPieces: 50,
    title: { en: 'Tulip Field Balloons', nl: 'Ballonnen boven tulpenvelden' },
    subtitle: { en: 'Rainbow hot air balloons & windmill', nl: 'Kleurrijke luchtballonnen & molen' },
  },
  {
    id: 'relaxing-comics-1',
    imageUrl: '/image-bank/relaxing-comics-1.webp',
    thumbUrl: '/image-bank/thumbs/relaxing-comics-1.webp',
    complexityTier: 'relaxing',
    category: 'comics',
    recommendedPieces: 50,
    title: { en: 'Sunday Farmers Market', nl: 'Zondagse boerenmarkt' },
    subtitle: { en: 'Strawberries, cheese wheels & playful pups', nl: 'Aardbeien, kazen & vrolijke honden' },
  },
  {
    id: 'relaxing-comics-2',
    imageUrl: '/image-bank/relaxing-comics-2.webp',
    thumbUrl: '/image-bank/thumbs/relaxing-comics-2.webp',
    complexityTier: 'relaxing',
    category: 'comics',
    recommendedPieces: 50,
    title: { en: 'Boardwalk Ice Cream', nl: 'IJskar op de boulevard' },
    subtitle: { en: 'Pink truck, lighthouse & cheeky gulls', nl: 'Roze ijswagen, vuurtoren & meeuwen' },
  },
  {
    id: 'relaxing-patterns-1',
    imageUrl: '/image-bank/relaxing-patterns-1.webp',
    thumbUrl: '/image-bank/thumbs/relaxing-patterns-1.webp',
    complexityTier: 'relaxing',
    category: 'patterns',
    recommendedPieces: 50,
    title: { en: 'Lisbon Tile Mosaic', nl: 'Portugese tegelmozaïek' },
    subtitle: { en: 'Cobalt, saffron & terracotta azulejos', nl: 'Kobaltblauwe & gele azulejo-tegels' },
  },
  {
    id: 'relaxing-patterns-2',
    imageUrl: '/image-bank/relaxing-patterns-2.webp',
    thumbUrl: '/image-bank/thumbs/relaxing-patterns-2.webp',
    complexityTier: 'relaxing',
    category: 'patterns',
    recommendedPieces: 50,
    title: { en: 'Botanical Patchwork Quilt', nl: 'Botanische patchwork-deken' },
    subtitle: { en: 'Embroidered fabric blocks & warm hues', nl: 'Geborduurde stofvakken & warme tinten' },
  },

  // ===========================================================================
  // BALANCED (8 puzzles — rich layered storytelling, natural palettes)
  // ===========================================================================
  {
    id: 'balanced-villages-1',
    imageUrl: '/image-bank/balanced-villages-1.webp',
    thumbUrl: '/image-bank/thumbs/balanced-villages-1.webp',
    complexityTier: 'balanced',
    category: 'villages',
    recommendedPieces: 100,
    title: { en: 'Alpine Twilight Express', nl: 'Alpen-avondexpress' },
    subtitle: { en: 'Snowy chalets, skaters & steam viaduct', nl: 'Besneeuwde chalets, schaatsers & trein' },
  },
  {
    id: 'balanced-villages-2',
    imageUrl: '/image-bank/balanced-villages-2.webp',
    thumbUrl: '/image-bank/thumbs/balanced-villages-2.webp',
    complexityTier: 'balanced',
    category: 'villages',
    recommendedPieces: 100,
    title: { en: 'Autumn Lantern Alley', nl: 'Herfstlaan in Kyoto' },
    subtitle: { en: 'Crimson maples, teahouses & ceramics', nl: 'Rode esdoorns, theehuizen & keramiek' },
  },
  {
    id: 'balanced-nature-1',
    imageUrl: '/image-bank/balanced-nature-1.webp',
    thumbUrl: '/image-bank/thumbs/balanced-nature-1.webp',
    complexityTier: 'balanced',
    category: 'nature',
    recommendedPieces: 100,
    title: { en: 'Sunlit Coral Reef', nl: 'Zonnig koraalrif' },
    subtitle: { en: 'Sea turtles, anemones & shafts of light', nl: 'Zeeschildpadden, anemonen & zonlicht' },
  },
  {
    id: 'balanced-nature-2',
    imageUrl: '/image-bank/balanced-nature-2.webp',
    thumbUrl: '/image-bank/thumbs/balanced-nature-2.webp',
    complexityTier: 'balanced',
    category: 'nature',
    recommendedPieces: 100,
    title: { en: 'Oak Canopy Treehouses', nl: 'Boomhutten in het eikenbos' },
    subtitle: { en: 'Rope bridges, lanterns & woodland owls', nl: 'Touwbruggen, lantaarns & bosuilen' },
  },
  {
    id: 'balanced-comics-1',
    imageUrl: '/image-bank/balanced-comics-1.webp',
    thumbUrl: '/image-bank/thumbs/balanced-comics-1.webp',
    complexityTier: 'balanced',
    category: 'comics',
    recommendedPieces: 100,
    title: { en: 'Grand Central Chaos', nl: 'Drukte op het centraal station' },
    subtitle: { en: 'Brass band, steam trains & runaway pup', nl: 'Fanfare, stoomtreinen & teckel op hol' },
  },
  {
    id: 'balanced-comics-2',
    imageUrl: '/image-bank/balanced-comics-2.webp',
    thumbUrl: '/image-bank/thumbs/balanced-comics-2.webp',
    complexityTier: 'balanced',
    category: 'comics',
    recommendedPieces: 100,
    title: { en: 'The Curious Bookshop', nl: 'De bijzondere boekhandel' },
    subtitle: { en: 'Spiral stairs, reading cats & tea tables', nl: 'Wenteltrap, katten & theetafels' },
  },
  {
    id: 'balanced-patterns-1',
    imageUrl: '/image-bank/balanced-patterns-1.webp',
    thumbUrl: '/image-bank/thumbs/balanced-patterns-1.webp',
    complexityTier: 'balanced',
    category: 'patterns',
    recommendedPieces: 100,
    title: { en: 'Art Nouveau Stained Glass', nl: 'Jugendstil glas-in-lood' },
    subtitle: { en: 'Jewel-toned irises & hummingbirds', nl: 'Irissen & kolibries in juweeltinten' },
  },
  {
    id: 'balanced-patterns-2',
    imageUrl: '/image-bank/balanced-patterns-2.webp',
    thumbUrl: '/image-bank/thumbs/balanced-patterns-2.webp',
    complexityTier: 'balanced',
    category: 'patterns',
    recommendedPieces: 100,
    title: { en: 'Potter’s Studio Table', nl: 'Tafel van de pottenbakker' },
    subtitle: { en: 'Glazed mugs, brushes & botanical tiles', nl: 'Geglazuurde mokken, kwasten & tegels' },
  },

  // ===========================================================================
  // CHALLENGING (8 puzzles — tight analogous palettes & repeating motifs)
  // ===========================================================================
  {
    id: 'challenging-villages-1',
    imageUrl: '/image-bank/challenging-villages-1.webp',
    thumbUrl: '/image-bank/thumbs/challenging-villages-1.webp',
    complexityTier: 'challenging',
    category: 'villages',
    recommendedPieces: 200,
    title: { en: 'Blue Pearl Stairways', nl: 'Blauwe trappen van Chefchaouen' },
    subtitle: { en: 'Analogous cobalt alleys & clay pots', nl: 'Kobaltblauwe steegjes & aardewerk' },
  },
  {
    id: 'challenging-villages-2',
    imageUrl: '/image-bank/challenging-villages-2.webp',
    thumbUrl: '/image-bank/thumbs/challenging-villages-2.webp',
    complexityTier: 'challenging',
    category: 'villages',
    recommendedPieces: 200,
    title: { en: 'Tuscan Terracotta Roofs', nl: 'Toscaanse dakpannen' },
    subtitle: { en: 'Warm sandstone chimneys & curved tiles', nl: 'Zandstenen schoorstenen & dakpannen' },
  },
  {
    id: 'challenging-nature-1',
    imageUrl: '/image-bank/challenging-nature-1.webp',
    thumbUrl: '/image-bank/thumbs/challenging-nature-1.webp',
    complexityTier: 'challenging',
    category: 'nature',
    recommendedPieces: 200,
    title: { en: 'Copper Maple Canopy', nl: 'Koperen herfstbladeren' },
    subtitle: { en: 'Layered russet & amber autumn leaves', nl: 'Gelaagde roodbruine esdoornbladeren' },
  },
  {
    id: 'challenging-nature-2',
    imageUrl: '/image-bank/challenging-nature-2.webp',
    thumbUrl: '/image-bank/thumbs/challenging-nature-2.webp',
    complexityTier: 'challenging',
    category: 'nature',
    recommendedPieces: 200,
    title: { en: 'Emerald Fern Wall', nl: 'Smaragdgroene varenwand' },
    subtitle: { en: 'Dense tropical monstera & mossy fronds', nl: 'Dichte tropische varens & mos' },
  },
  {
    id: 'challenging-comics-1',
    imageUrl: '/image-bank/challenging-comics-1.webp',
    thumbUrl: '/image-bank/thumbs/challenging-comics-1.webp',
    complexityTier: 'challenging',
    category: 'comics',
    recommendedPieces: 200,
    title: { en: 'Clockmaker’s Sepia Attic', nl: 'Zolder van de klokkenmaker' },
    subtitle: { en: 'Brass gears, cuckoo clocks & owls', nl: 'Tandwielen, koekoeksklokken & uilen' },
  },
  {
    id: 'challenging-comics-2',
    imageUrl: '/image-bank/challenging-comics-2.webp',
    thumbUrl: '/image-bank/thumbs/challenging-comics-2.webp',
    complexityTier: 'challenging',
    category: 'comics',
    recommendedPieces: 200,
    title: { en: 'Icy Alpine Ski Rush', nl: 'Drukte op de skipiste' },
    subtitle: { en: 'Snowballs, gondolas & winter blue palette', nl: 'Sneeuwballen, liften & winterblauw' },
  },
  {
    id: 'challenging-patterns-1',
    imageUrl: '/image-bank/challenging-patterns-1.webp',
    thumbUrl: '/image-bank/thumbs/challenging-patterns-1.webp',
    complexityTier: 'challenging',
    category: 'patterns',
    recommendedPieces: 200,
    title: { en: 'Crimson Persian Weave', nl: 'Karmozijnrood Perzisch tapijt' },
    subtitle: { en: 'Intricate knotted medallions & paisley', nl: 'Fijngeweven medaillons & motieven' },
  },
  {
    id: 'challenging-patterns-2',
    imageUrl: '/image-bank/challenging-patterns-2.webp',
    thumbUrl: '/image-bank/thumbs/challenging-patterns-2.webp',
    complexityTier: 'challenging',
    category: 'patterns',
    recommendedPieces: 200,
    title: { en: 'Watchmaker’s Cogwheels', nl: 'Uurwerken & tandwielen' },
    subtitle: { en: 'Overlapping brass gears & ruby jewels', nl: 'Messing radertjes & robijnlagers' },
  },

  // ===========================================================================
  // BRUTAL (8 puzzles — near-monochrome visual labyrinths for true experts)
  // ===========================================================================
  {
    id: 'brutal-villages-1',
    imageUrl: '/image-bank/brutal-villages-1.webp',
    thumbUrl: '/image-bank/thumbs/brutal-villages-1.webp',
    complexityTier: 'brutal',
    category: 'villages',
    recommendedPieces: 300,
    title: { en: 'Whitewashed Cycladic Maze', nl: 'Witgekalkt eilandenlabyrint' },
    subtitle: { en: 'Monochrome limestone roofs from above', nl: 'Monochrome kalkdaken van bovenaf' },
  },
  {
    id: 'brutal-villages-2',
    imageUrl: '/image-bank/brutal-villages-2.webp',
    thumbUrl: '/image-bank/thumbs/brutal-villages-2.webp',
    complexityTier: 'brutal',
    category: 'villages',
    recommendedPieces: 300,
    title: { en: 'Misty Slate Chimneys', nl: 'Mistige leistenen daken' },
    subtitle: { en: 'Endless wet charcoal roof tiles', nl: 'Eindeloze natte antracietpannen' },
  },
  {
    id: 'brutal-nature-1',
    imageUrl: '/image-bank/brutal-nature-1.webp',
    thumbUrl: '/image-bank/thumbs/brutal-nature-1.webp',
    complexityTier: 'brutal',
    category: 'nature',
    recommendedPieces: 300,
    title: { en: 'Basalt River Pebbles', nl: 'Basalt rivierkiezels' },
    subtitle: { en: 'Thousands of smooth monochrome stones', nl: 'Duizenden gladde grijze kiezels' },
  },
  {
    id: 'brutal-nature-2',
    imageUrl: '/image-bank/brutal-nature-2.webp',
    thumbUrl: '/image-bank/thumbs/brutal-nature-2.webp',
    complexityTier: 'brutal',
    category: 'nature',
    recommendedPieces: 300,
    title: { en: 'Frosted Silver Birches', nl: 'Berijpte zilverberken' },
    subtitle: { en: 'Pale ivory trunks & winter branches', nl: 'Ivoorwitte stammen & wintertakken' },
  },
  {
    id: 'brutal-comics-1',
    imageUrl: '/image-bank/brutal-comics-1.webp',
    thumbUrl: '/image-bank/thumbs/brutal-comics-1.webp',
    complexityTier: 'brutal',
    category: 'comics',
    recommendedPieces: 300,
    title: { en: 'Penguin Opera House', nl: 'Pinguïn-operazaal' },
    subtitle: { en: 'Hundreds of bow-tied penguins in ink', nl: 'Honderden pinguïns met vlinderdas' },
  },
  {
    id: 'brutal-comics-2',
    imageUrl: '/image-bank/brutal-comics-2.webp',
    thumbUrl: '/image-bank/thumbs/brutal-comics-2.webp',
    complexityTier: 'brutal',
    category: 'comics',
    recommendedPieces: 300,
    title: { en: 'Impossible Cat Staircases', nl: 'Onmogelijke kattentrappen' },
    subtitle: { en: 'Sepia ink Escher labyrinth & tiny cats', nl: 'Sepia Escher-doolhof vol katten' },
  },
  {
    id: 'brutal-patterns-1',
    imageUrl: '/image-bank/brutal-patterns-1.webp',
    thumbUrl: '/image-bank/thumbs/brutal-patterns-1.webp',
    complexityTier: 'brutal',
    category: 'patterns',
    recommendedPieces: 300,
    title: { en: 'Ivory Zellige Tessellation', nl: 'Ivoren sterrenmozaïek' },
    subtitle: { en: 'Carved sandstone geometric symmetry', nl: 'Geometrisch stucwerk in één tint' },
  },
  {
    id: 'brutal-patterns-2',
    imageUrl: '/image-bank/brutal-patterns-2.webp',
    thumbUrl: '/image-bank/thumbs/brutal-patterns-2.webp',
    complexityTier: 'brutal',
    category: 'patterns',
    recommendedPieces: 300,
    title: { en: 'Sea of Paper Cranes', nl: 'Zee van kraanvogels' },
    subtitle: { en: 'Wing-to-wing folded white origami', nl: 'Honderden witte origami-vogels' },
  },
];

// Curated 4-card home showcase (one per complexity tier so range is immediately tangible)
export const FEATURED_SHELF_IDS = [
  'relaxing-villages-1',
  'balanced-comics-1',
  'challenging-villages-1',
  'brutal-comics-1',
] as const;

// Free cached Daily Featured AI Wasgij puzzles (0 credits, rotates by UTC day)
export const DAILY_FEATURED_WASGIJ: readonly DailyFeaturedWasgijItem[] = [
  {
    id: 'daily-wasgij-brunch',
    twistType: 'mystery',
    clueUrl: '/daily-wasgij/brunch-clue.webp',
    clueThumbUrl: '/daily-wasgij/brunch-clue-thumb.webp',
    solutionUrl: '/daily-wasgij/brunch-solution.webp',
    recommendedPieces: 100,
    title: {
      en: 'Canal-Side Brunch Chaos',
      nl: 'Zondagsbrunch aan de gracht',
    },
    boxTagline: {
      en: 'Waiter, dachshund, seagull & a very tall cheese boat — puzzle what happens 2 minutes later!',
      nl: 'Ober, teckel, meeuw & een hoge kaasboot — puzzel wat er 2 minuten later gebeurt!',
    },
    hintsLeaflet: {
      en: [
        'Start with the canal on the right: the cheese boat didn’t quite clear the brick bridge — look for yellow wheels floating in the water.',
        'Check the orange-and-white striped café awning on the top left: that greedy seagull didn’t leave empty-beaked.',
        'In the lower-left terrace, follow the red apron and scattered croissants to see who won the tug-of-war with the dachshund’s leash!',
      ],
      nl: [
        'Begin bij de gracht rechts: de kaasboot paste net niet onder de stenen brug door — zoek naar gele kazen in het water.',
        'Kijk naar de oranje-wit gestreepte luifel linksboven: de brutale meeuw ging er niet met lege snavel vandoor.',
        'Volg linksonder op het terras het rode schort en de vliegende croissants om te zien hoe het afliep met de hondenriem!',
      ],
    },
  },
  {
    id: 'daily-wasgij-museum',
    twistType: 'original',
    clueUrl: '/daily-wasgij/museum-clue.webp',
    clueThumbUrl: '/daily-wasgij/museum-clue-thumb.webp',
    solutionUrl: '/daily-wasgij/museum-solution.webp',
    recommendedPieces: 100,
    title: {
      en: 'Shock at the Grand Gallery',
      nl: 'Paniek in het kunstmuseum',
    },
    boxTagline: {
      en: 'Everyone is gasping and pointing past you — flip the camera 180° and puzzle what they see!',
      nl: 'Iedereen schrikt en wijst jouw kant op — draai de camera 180° en puzzel wat ze zien!',
    },
    hintsLeaflet: {
      en: [
        'Build the bottom edge first: you’ll spot the backs of the little girl in yellow overalls, the blue guard, and the red-cap school kids.',
        'The center wall is framed in rich crimson velvet curtains between two tall marble columns — with a very famous portrait inside.',
        'Look near the wooden stepladder and marble pedestal: two unexpected furry art critics have taken over the exhibition!',
      ],
      nl: [
        'Leg eerst de onderrand: daar zie je de ruggen van het meisje in de gele tuinbroek, de bewaker en de schoolkinderen met rode petjes.',
        'De middenwand heeft rode fluwelen gordijnen tussen marmeren zuilen — met een wereldberoemd portret in het midden.',
        'Kijk rond de houten trap en de marmeren sokkel: twee onverwachte harige kunstcritici hebben de zaal overgenomen!',
      ],
    },
  },
];

export function getTodaysFeaturedWasgij(date = new Date()): DailyFeaturedWasgijItem {
  const utcDay = Math.floor(date.getTime() / (24 * 60 * 60 * 1000));
  return DAILY_FEATURED_WASGIJ[Math.abs(utcDay) % DAILY_FEATURED_WASGIJ.length];
}
