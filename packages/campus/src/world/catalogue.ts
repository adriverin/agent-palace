// The words that `generate` uses for how things look. The engine has a drawing for each, and
// anything that it does not know becomes a plain crate. Add at the end: choices are made by
// counting, and what has been chosen is stored by its word.

/** Walls and roof. The hue of the building goes with it. */
export const styles = ['brick', 'timber', 'stone', 'glass', 'adobe', 'marble', 'copper', 'thatch'] as const;

/** They stand before a building and take 4 by 4 tiles. A tall one may be drawn beyond that, upwards. */
export const landmarks = [
  'windmill', 'obelisk', 'lighthouse', 'great-oak', 'observatory', 'rocket', 'fountain', 'water-tower', 'pagoda', 'balloon', 'statue', 'crystal',
  'ship', 'carousel', 'stone-circle', 'radio-mast', 'sundial', 'dinosaur', 'totem', 'bell-tower', 'giant-chess', 'torii', 'anchor', 'beehive',
] as const;
/** Only the headquarters has this one. */
export const mainLandmark = 'clock-tower';

export const hues = 12;

interface Look {
  w: number;
  h: number;
  /** Flat things and low plants can be walked over. */
  flat?: true;
  /** What it is, for whoever draws it. */
  is: string;
}
/** Everything that can stand somewhere, with the tiles that it takes. */
export const props = {
  // Outdoors.
  oak: { w: 2, h: 2, is: 'round, broad tree' },
  pine: { w: 2, h: 2, is: 'tall, dark conifer' },
  birch: { w: 2, h: 2, is: 'slim tree, white trunk, light green' },
  cherry: { w: 2, h: 2, is: 'tree in pink blossom' },
  maple: { w: 2, h: 2, is: 'tree in autumn colours' },
  willow: { w: 2, h: 2, is: 'hanging branches, by the water' },
  apple: { w: 2, h: 2, is: 'low tree with red fruit' },
  bush: { w: 1, h: 1, is: 'round shrub' },
  hedge: { w: 1, h: 1, is: 'clipped, rows of them join up' },
  flowers: { w: 1, h: 1, flat: true, is: 'a few flowers' },
  mushrooms: { w: 1, h: 1, flat: true, is: 'red caps' },
  reeds: { w: 1, h: 1, flat: true, is: 'at the edge of water' },
  lily: { w: 1, h: 1, is: 'water lily, on water' },
  rock: { w: 1, h: 1, is: 'grey stone' },
  boulder: { w: 2, h: 2, is: 'large grey stone' },
  menhir: { w: 1, h: 2, is: 'standing stone' },
  stump: { w: 1, h: 1, is: 'tree stump' },
  log: { w: 2, h: 1, is: 'fallen trunk' },
  lamp: { w: 1, h: 1, is: 'street lamp' },
  bench: { w: 2, h: 1, is: 'park bench' },
  signpost: { w: 1, h: 1, is: 'at a crossing' },
  boat: { w: 2, h: 1, is: 'rowing boat, on water' },
  well: { w: 2, h: 2, is: 'with a small roof' },
  beds: { w: 2, h: 1, is: 'vegetable bed' },
  pond: { w: 3, h: 2, is: 'small round pond' },
  picnic: { w: 2, h: 2, is: 'table with benches' },
  sculpture: { w: 1, h: 1, is: 'small, on a plinth' },
  // Indoors, against the upper wall.
  bookcase: { w: 2, h: 1, is: 'full of books' },
  shelf: { w: 2, h: 1, is: 'boxes and folders' },
  cabinet: { w: 1, h: 1, is: 'filing cabinet' },
  whiteboard: { w: 3, h: 1, is: 'with a sketch on it' },
  server: { w: 1, h: 1, is: 'rack with small lights' },
  workbench: { w: 3, h: 1, is: 'with tools' },
  tank: { w: 3, h: 1, is: 'aquarium with fish' },
  counter: { w: 3, h: 1, is: 'kitchen counter' },
  coffee: { w: 1, h: 1, is: 'coffee machine' },
  map: { w: 3, h: 1, is: 'large map on the wall' },
  pinboard: { w: 2, h: 1, is: 'notes and string' },
  arcade: { w: 1, h: 1, is: 'arcade cabinet' },
  planter: { w: 2, h: 1, is: 'trough with green plants' },
  screen: { w: 3, h: 1, is: 'large screen on the wall' },
  chemistry: { w: 2, h: 1, is: 'flasks and burners' },
  // Indoors, standing free.
  plant: { w: 1, h: 1, is: 'in a pot' },
  palm: { w: 1, h: 1, is: 'tall, in a pot' },
  globe: { w: 1, h: 1, is: 'on a stand' },
  easel: { w: 1, h: 1, is: 'with a picture' },
  telescope: { w: 1, h: 1, is: 'on a tripod' },
  piano: { w: 2, h: 1, is: 'upright piano' },
  drum: { w: 1, h: 1, is: 'drum' },
  cooler: { w: 1, h: 1, is: 'water cooler' },
  sofa: { w: 2, h: 1, is: 'soft, in the hue of the room' },
  table: { w: 2, h: 1, is: 'low table' },
  crate: { w: 1, h: 1, is: 'wooden box' },
  robot: { w: 1, h: 1, is: 'half finished robot' },
  orrery: { w: 2, h: 2, is: 'model of the planets' },
  reception: { w: 3, h: 1, is: 'desk with a bell' },
  rug: { w: 4, h: 2, flat: true, is: 'in the hue of the room' },
} as const satisfies Record<string, Look>;
export type PropKind = keyof typeof props;
export const look = (kind: PropKind): Look => props[kind];

/** What is in a room of this kind: along the upper wall, and in its corners. */
export const interiors: Record<string, { wall: PropKind[]; floor: PropKind[] }> = {
  library: { wall: ['bookcase', 'bookcase', 'bookcase', 'cabinet'], floor: ['globe', 'plant', 'bookcase'] },
  greenhouse: { wall: ['planter', 'planter', 'planter', 'palm'], floor: ['palm', 'plant', 'plant', 'planter'] },
  workshop: { wall: ['workbench', 'shelf', 'workbench', 'crate'], floor: ['crate', 'robot', 'crate'] },
  laboratory: { wall: ['chemistry', 'whiteboard', 'chemistry', 'cabinet'], floor: ['robot', 'cooler', 'plant'] },
  studio: { wall: ['pinboard', 'whiteboard', 'pinboard'], floor: ['easel', 'easel', 'plant'] },
  lounge: { wall: ['coffee', 'counter', 'planter', 'cooler'], floor: ['sofa', 'plant', 'table', 'sofa'] },
  'map-room': { wall: ['map', 'cabinet', 'map', 'shelf'], floor: ['globe', 'table', 'globe'] },
  archive: { wall: ['shelf', 'cabinet', 'cabinet', 'shelf', 'cabinet'], floor: ['crate', 'cabinet', 'shelf'] },
  kitchen: { wall: ['counter', 'coffee', 'counter', 'cooler'], floor: ['table', 'plant', 'crate'] },
  'music-room': { wall: ['pinboard', 'shelf', 'planter'], floor: ['piano', 'drum', 'drum'] },
  'server-room': { wall: ['server', 'server', 'server', 'screen', 'server'], floor: ['server', 'server', 'cooler'] },
  aquarium: { wall: ['tank', 'tank', 'planter', 'tank'], floor: ['palm', 'plant', 'table'] },
  arcade: { wall: ['arcade', 'arcade', 'screen', 'arcade'], floor: ['arcade', 'sofa', 'plant'] },
  planetarium: { wall: ['screen', 'bookcase', 'map'], floor: ['telescope', 'orrery', 'globe'] },
  bureau: { wall: ['whiteboard', 'bookcase', 'pinboard', 'cabinet'], floor: ['plant', 'sofa', 'plant'] },
  lobby: { wall: [], floor: ['palm', 'sofa', 'palm', 'plant', 'sofa', 'sculpture'] },
};
/** For rooms of tasks. An office is always a `bureau`, a hall a `lobby`. */
export const motifs = Object.keys(interiors).filter((m) => m !== 'bureau' && m !== 'lobby');
