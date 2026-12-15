/**
 * M2.10 asset manifest (public/art/manifest.json): one entry per entity type - art key, cutout layers, anchor / pivots, scale,
 * palette and placeholder look. The 2D view reads art data ONLY from here; `billboard` and `model3d` are reserved for a 2.5D or
 * 3D renderer and ignored today. Pivots are texture pixels; displayH is world px (32 px per tile).
 */
export interface ManifestLayer { name: string; file: string; pivot: [number, number] }
export interface ManifestPlaceholder { shape: 'rect' | 'circle'; fill: string; stroke?: string; strokeW?: number; winding?: string; flash?: string; recover?: string }
/** One animation state for future frame-based art (Agent-Sprite-Forge style): frames share `anchor` (baseline) so they align. */
export interface ManifestAnimState {
  /** M2.12: KEYS OF `poses` (hand-drawn frames on ONE canvas with ONE anchor), played at `fps` with the `loop` policy */
  frames?: string[]; fps?: number;
  /** cycle | pingpong | oneshot | hold (ASF clip loop policy); boolean kept for old entries */
  loop?: boolean | 'cycle' | 'pingpong' | 'oneshot' | 'hold';
  ticks?: number;                     // duration at 60 Hz
  layerMotion?: string;               // code rig motion on the shared anchor
  pose?: string | null;               // authored pose (key of `poses`) shown in this state
  events?: string[];                  // tell / hit / ... (ASF clip events)
  /** telegraph points in ticks from the start of the state (tell = readable from here, hit = the sim resolves the attack). The sim owns real timing. */
  eventsAt?: { tell: number; hit: number | null } | null;
  /** how long a one-shot frame (hurt / the release frame after a tell) is held, ms (presentation clock) */
  holdMs?: number | null;
  /** true = plays on a ghost view after the sim removed the entity (death): no input lock, no collision, no effect on combat */
  presentationOnly?: boolean;
  notes?: string;
}
/** M2.12 held-weapon prop layer of the cut-out hero: pivot = grip point (prop texture px), put on the hero's weapon pivot behind the 'hand' layer. */
export interface ManifestProp { file: string; texture: [number, number]; pivot: [number, number]; texScale: number; restDeg: number }
export interface ManifestEntity {
  kind: 'player' | 'enemy' | 'boss' | 'item' | 'trap' | 'card';
  name?: string;
  accent?: string;                    // identity colour (status-free); silhouettes differ per type
  hitbox?: number;                    // the sim hitbox (documentation only - art never changes it)
  art: string | null;                 // art key (folder under public/art) or null = placeholder only
  render: 'puppet' | 'sprite' | 'placeholder';
  texture?: [number, number];         // texture size of every layer (px)
  anchor?: [number, number];          // feet / ground-contact point in texture px (the shared baseline)
  displayH?: number;                  // drawn height in world px
  feetDropPx?: number;
  layers?: ManifestLayer[];
  /** authored per-action poses on ONE canvas with ONE anchor (e.g. idle, windup) -> file */
  poses?: Record<string, string>;
  /** M2.12 player only: one prop layer per weapon id (the quill keeps the glove+feather 'weapon' layer) */
  props?: Record<string, ManifestProp>;
  /** soft dark contact shadow under the feet (world px) - contrast on dark floors without any light outline */
  shadow?: { w: number; h: number; alpha: number };
  placeholder: ManifestPlaceholder;
  palette?: Record<string, string>;
  states?: Record<string, ManifestAnimState>;
  billboard?: { file: string; pivot: [number, number] | null; worldH?: number; decal?: boolean } | null;   // reserved: 2.5D camera-facing quad (decal = lies on the floor)
  model3d?: { file: string; scale: number; yaw0: number } | null;                    // reserved: glTF path etc.
}
export interface AssetManifest {
  version: number;
  doc?: string;
  entities: Record<string, ManifestEntity>;
  projectiles?: Record<string, { placeholder: ManifestPlaceholder }>;
}

/** Phaser texture key for a manifest art file. */
export const artKey = (file: string): string => `art:${file}`;

export const hex = (s: string | undefined, d = 0): number => (s ? parseInt(s.replace('#', '').slice(0, 6), 16) : d);

export const EMPTY_MANIFEST: AssetManifest = { version: 0, entities: {} };

/** Entry for a type, falling back to a plain placeholder (so a missing manifest never breaks the game). */
export function entry(m: AssetManifest, type: string, fallbackFill = '#c0c0c0'): ManifestEntity {
  return m.entities[type] ?? { kind: type === 'player' ? 'player' : 'enemy', art: null, render: 'placeholder', placeholder: { shape: 'rect', fill: fallbackFill, stroke: '#2a0d0a', strokeW: 2 } };
}
