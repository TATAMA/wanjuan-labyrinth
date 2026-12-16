/** M3(c): five floor themes (one per dungeon floor, cycling after 5). Palettes follow docs/REDESIGN-M3.md section 5. Floor 1 is the darkest so the paper-bordered
 *  origami cast and the red telegraphs read best where new players start. Pure data: no Phaser import. */
export interface FloorTheme {
  key: string; name: string;
  floorA: number; floorB: number;   // checker tiles
  fold: number; foldAlpha: number;  // faint paper-fold crease on every other tile
  wall: number; wallShadow: number; rim: number;
  books: number[];                  // spine colours on the shelf walls
  door: number;
}
export const FLOOR_THEMES: FloorTheme[] = [   // follows docs/REDESIGN-M3.md section 5
  { key: 'reading-room', name: '閱覽室', floorA: 0x16110d, floorB: 0x1a1410, fold: 0x3e3022, foldAlpha: 0.4,      // dark walnut, dimmed (user: no bright floor 1)
    wall: 0x3a2716, wallShadow: 0x1a0f06, rim: 0xc09a5a, books: [0x8e3a30, 0x2f5f86, 0x47704a, 0xb08a3a, 0x6a4a2a], door: 0x34281c },
  { key: 'ink-workshop', name: '墨水工坊', floorA: 0x161c2c, floorB: 0x1a2132, fold: 0x34406a, foldAlpha: 0.4,     // indigo blotting-paper tiles
    wall: 0x2a3448, wallShadow: 0x10141e, rim: 0xc8a878, books: [0x2e4a8a, 0x4a6a9a, 0xb89a6a, 0x1e2a50, 0x8aa0c0], door: 0x242c3c },
  { key: 'archive', name: '檔案庫', floorA: 0x19221c, floorB: 0x1d2720, fold: 0x3c5644, foldAlpha: 0.4,          // sage ledger paper, manila boxes
    wall: 0x34442e, wallShadow: 0x141c10, rim: 0xd8c08a, books: [0x6a8a64, 0xc8b078, 0x4a6458, 0x8a9a7a, 0xa88a5a], door: 0x2a3424 },
  { key: 'candle-hall', name: '燭光抄本廳', floorA: 0x22141f, floorB: 0x281824, fold: 0x5a2e46, foldAlpha: 0.4,    // plum tiles with candle-gold trim
    wall: 0x4a1e2c, wallShadow: 0x200a12, rim: 0xe8b860, books: [0x8a2a3a, 0x5a2a5a, 0xd0a040, 0x6a1a2a, 0xe0c890], door: 0x3a1a26 },
  { key: 'grand-library', name: '館長的大圖書館', floorA: 0x141a2e, floorB: 0x182036, fold: 0x5a5a3a, foldAlpha: 0.45, // midnight star-chart paper, old gold
    wall: 0x22284a, wallShadow: 0x0c0e1e, rim: 0xe8cc80, books: [0x2a3a7a, 0xc9a227, 0xe8dcc0, 0x7a2a3a, 0x3a5a8a], door: 0x1e2440 },
];
/** hub / non-dungeon rooms keep the original warm library look */
export const HUB_THEME: FloorTheme = { key: 'hub', name: '萬卷大廳', floorA: 0x2a2238, floorB: 0x2f2640, fold: 0x3e3450, foldAlpha: 0,
  wall: 0x5a3d22, wallShadow: 0x2a1a0c, rim: 0xe2c98f, books: [0xb5483a, 0x3f7cac, 0x5b8c5a, 0xc9a227, 0x7a4e9c], door: 0x4a3a2a };
export function floorTheme(mode: string, floor: number): FloorTheme {
  return mode === 'dungeon' ? FLOOR_THEMES[(Math.max(1, floor) - 1) % FLOOR_THEMES.length] : HUB_THEME;
}
