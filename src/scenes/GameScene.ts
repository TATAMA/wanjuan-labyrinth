import Phaser from 'phaser';
import { EXTRA_WEAPONS, loadTuning, WEAPON_IDS, type EnemyType, type SecondaryDef, type PuddleDef, type StatusId, type SwingStats, type TrapKind, type Tuning, type WeaponId } from '../tuning';
import { STATUS_DEFS, StatusSet, statusDef } from '../status';
import { DrainBar, Squash, fmtDamage } from '../feel';
import { HeroSprite, type HeroMeta } from '../hero';
import { floorCfg, planTraps, validateTraps, type TrapSpec } from '../dungeon/traps';
import weaponDoc from '../data/weapons.json';
import {
  CARDS, RARITY_COLOR, RARITY_CSS, RARITY_LABEL, SYNERGIES, cardById, computeStats, loadCodex, rewardRng, rollDrop, rollOffer, saveCodex,
  type CardStats,
  CAT_LABEL, cardCat, carriedCards, loadPocket, savePocket,
} from '../cards';
import { parseSeed } from '../dungeon/rng';
import { checkLayout, generateFloor, type FloorLayout, type RoomNode } from '../dungeon/generate';
import {
  COLS, DIRS, DIR_VEC, OPPOSITE, ROWS, TEMPLATES, TILE, doorCells, entryTile, markers, templateById, validateTemplate,
  type Dir, type RoomType, type Template,
} from '../dungeon/templates';
import { FlowField, UNREACHABLE } from '../dungeon/pathfind';
import { Backpack, HOTBAR_SLOTS, ITEMS, cssToInt, itemById, itemEffectText, rollItemId } from '../items';

import {
  FONT, PState, Mode, FLOOR, WALL, DOOR, Enemy, IntentKind, Intent, PopStyle, Tele, Ring, Bolt, PBolt, Trap, CardDrop, GroundWeapon, WeaponSlot, SecKind, SEC_KIND, FloorTrap, Arrow, Puddle, Lob, Boom, Whirl, SlashFx, WEAPON_INFO, WEAPONS_KEY, TRAP_INFO, ChoiceSource, ItemDrop, lerpColor, GameState,
} from '../sim/defs';
import { GameSim, applyCombatTuning, type StepResult } from '../sim/GameSim';
import type { SimEvent } from '../sim/events';
import { entityStates } from '../sim/snapshot';
import { fingerprint, runScenario, simApi, simDump } from '../sim/scenario';
import { EntityViews } from '../view/EntityViews';
import { NullRenderer } from '../view/NullRenderer';
import { artKey, EMPTY_MANIFEST, type AssetManifest } from '../view/manifest';
import { ProjectileLayer2D, Renderer2D } from '../view/phaser2d/Renderer2D';
import { floorTheme } from '../view/floorThemes';
import { Ambient, drawDecor, drawSmoothRoom, hashPick, setPieceSlots } from '../view/roomDecor';
import { PC, drawExitStairs, drawTreasurePage, drawCardDrop, drawFlyingBook, drawInkBall, drawInkDart, drawInkPool, drawLandingMark, drawPaperRing, drawPedestal, drawShieldJacket, drawWeaponProp, groundShadow, paperShape, paperStroke } from '../view/papercraftProps';
import { dioramaTheme, drawDioramaBackdrop, drawDioramaEntityShadows, drawDioramaFloorLayer, drawDioramaFrontLip, drawDioramaWallLayer, type DioramaRoomInfo, type ShadowEntity } from '../view/dioramaStage';
import { drawTrapSkin, drawBigShallowPool, drawBigTrap } from '../view/trapSkins';
import { TRAP_SKINS } from '../dungeon/traps';
import { EDICTS, EDICT_MAX_INK, EVENT_NAME, clampEdicts, loadMeta, saveMeta, inkOf, activeEdictNames, PAPER_REWARDS, CONTENT_MILESTONES } from '../sim/expansion';
import { drawCounter, drawEventProp, drawEnemyMarks, drawInkPools, drawBossSummons, drawTide, drawRain, drawNight, eliteLabel } from '../view/expansionView';

import { HUD_STRIP, RES } from '../view/res';
import { cachePaperUi, cacheTextColors } from '../view/paperUiCache';
import { UI, CAT_COLOR, paperTextColor, paperUiInt, paperSheet, paperSlot, paperRibbon, paperButton, paperHeart, paperCardFace, paperTag, foldedCorner, dressPaperPanels, drawHudTray, tiltedSticker } from '../view/paperUi';
import { ProjGfx, proj, projX, projY, unproj, scaleAt, TOP, BOTTOM, KY, S_BACK, S_FRONT, ROOM_W, ROOM_H } from '../view/viewProj';
/** Bottom HUD margin: rows moved from the room (y 428 / 464) into the strip below the room (room bottom = 480). */
const HUD_ROW1 = 480 + 22, HUD_ROW2 = 480 + 62, HUD_DY1 = HUD_ROW1 - 428, HUD_DY2 = HUD_ROW2 - 464;
import { MoveKeys } from '../view/moveKeys';
import { mobileTouch } from '../view/mobileTouch';
/** M3 3/4 view: how far (px) an interior obstacle's papercraft art may rise above its own cells (it fades when anything is behind it). */
const PIECE_RISE = 40;
import { SpritePool } from '../view/phaser2d/SpritePool';
import type { EnemyView2D } from '../view/phaser2d/EnemyView2D';
import type { RenderMode } from '../view/types';

interface Pop { t: Phaser.GameObjects.Text; eid: number; style: PopStyle; val: number; born: number; x: number; y: number; color: string; tag: string }

export class GameScene extends Phaser.Scene {
  sim!: GameSim;
  /** M2.10 presentation: entity views (2D Phaser or null) + pooled projectiles, built from the asset manifest. */
  views!: EntityViews;
  renderMode: RenderMode = '2d';
  manifest: AssetManifest = EMPTY_MANIFEST;
  private renderer2d: Renderer2D | null = null;
  /** M2.11 ink art for enemies / items / traps / cards on (tuning.render.art, ?art=off|on); false = placeholders */
  artOn = false;
  private trapSprites: SpritePool | null = null;
  private pickupSprites: SpritePool | null = null;
  private projectiles: ProjectileLayer2D | null = null;

  private keys!: Record<string, Phaser.Input.Keyboard.Key>;

  private contextMenuPrevented = 0;

  private aimGfx!: Phaser.GameObjects.Graphics;

  private slashGfx!: Phaser.GameObjects.Graphics;

  private choiceUi: Phaser.GameObjects.Container | null = null;

  private choiceCards: Array<{ bg: Phaser.GameObjects.Rectangle; x: number; y: number; w: number; h: number; color: number; framed?: boolean; sel?: Phaser.GameObjects.Rectangle; badge?: Phaser.GameObjects.Text }> = [];
  /**
   * Card choice confirmation (2026-12-25, user: BOSS 勝利選卡新增確認按鈕 避免誤選). Every card-choice panel (guardian / floor boss,
   * treasure, event, and the 通關選指定卡 clear reward) now needs select-then-confirm: clicking a card (or 1 / 2 / 3) only highlights it,
   * [確認選擇] (or Enter) commits. Input is ignored for CHOICE_GRACE_MS after the panel opens so the click that killed the boss
   * cannot select or confirm anything.
   */
  private choiceSel = -1;
  private choiceOpenedAt = 0;
  private choiceConfirmRect = { x: 0, y: 0, w: 0, h: 0 };
  private choiceConfirmBtn: { bg: Phaser.GameObjects.Rectangle; label: Phaser.GameObjects.Text } | null = null;
  private choiceIgnoredInputs = 0;
  private static readonly CHOICE_GRACE_MS = 300;

  private panelUi: Phaser.GameObjects.Container | null = null;

  private victoryUi!: Phaser.GameObjects.Container;

  private victoryText!: Phaser.GameObjects.Text;

  private secHud!: Phaser.GameObjects.Text;

  private bagDrag = false;

  private bagRects: Array<{ kind: 'stack' | 'hot'; i: number; id: string | null; x: number; y: number; w: number; h: number }> = [];

  private bagInfo: Phaser.GameObjects.Text | null = null;

  private audio: AudioContext | null = null;

  private stLabel!: Phaser.GameObjects.Text;

  private stBg!: Phaser.GameObjects.Rectangle;

  private stFill!: Phaser.GameObjects.Rectangle;

  private stText!: Phaser.GameObjects.Text;

  private hotBg: Phaser.GameObjects.Rectangle[] = [];
  private cardSlots: Array<{ frame: Phaser.GameObjects.Image; bg: Phaser.GameObjects.Rectangle; icon: Phaser.GameObjects.Text; count: Phaser.GameObjects.Text; cd: Phaser.GameObjects.Rectangle }> = [];
  private binderText: Phaser.GameObjects.Text | null = null;
  private pocketRects: Array<{ id: string; x: number; y: number; w: number; h: number }> = [];
  private quick: Record<'hp' | 'stamina', { bg: Phaser.GameObjects.Rectangle; icon: Phaser.GameObjects.Text; img: Phaser.GameObjects.Image; count: Phaser.GameObjects.Text; cd: Phaser.GameObjects.Rectangle }> = {} as never;

  private hotIcon: Phaser.GameObjects.Text[] = [];
  private hotImg: Phaser.GameObjects.Image[] = [];

  private hotCount: Phaser.GameObjects.Text[] = [];

  private hotCd: Phaser.GameObjects.Rectangle[] = [];

  private statusTexts: Phaser.GameObjects.Text[] = [];

  private statusGfx!: Phaser.GameObjects.Graphics;

  private trapGfx!: Phaser.GameObjects.Graphics;

  private slashFx: SlashFx[] = [];

  private codexPage = 0;

  private codexTabs: Array<{ page: number; x: number; y: number; w: number; h: number }> = [];

  private rings: Array<Ring & { paper?: 'push' | 'blast' | 'soft' }> = [];


  private heroLoadFailed = false;



  private heroOverride: boolean | null = null;   // ?hero=off / ?hero=on (tests, comparison shots)

  // M2.8 feel: damage numbers, player squash, boss bar
  private pops: Pop[] = [];

  private popPool: Phaser.GameObjects.Text[] = [];

  private popsCreated = 0;

  private popsMerged = 0;


  private bossDrain = new Map<number, DrainBar>();

  private bossGfx!: Phaser.GameObjects.Graphics;

  private bossLabel!: Phaser.GameObjects.Text;

  private bossShown = false;

  private fanFx: { a: number; spread: number; len: number; born: number } | null = null;

  private fxGfx!: Phaser.GameObjects.Graphics;

  private pickupGfx!: Phaser.GameObjects.Graphics;

  private cardIcons: Phaser.GameObjects.GameObject[] = [];

  private cardIconRects: Array<{ id: string; x: number; y: number; w: number; h: number }> = [];

  private tooltip!: Phaser.GameObjects.Text;

  // visuals
  private roomGfx!: Phaser.GameObjects.Graphics;

  private doorGfx!: Phaser.GameObjects.Graphics;

  private propGfx!: Phaser.GameObjects.Graphics;
  private ambient: Ambient | null = null;
  private floorTex: Phaser.GameObjects.TileSprite | null = null;
  private floorMesh: Phaser.GameObjects.Mesh2D | null = null;
  private backdropGfx!: Phaser.GameObjects.Graphics;
  private dioramaFloorGfx!: Phaser.GameObjects.Graphics;
  private dioramaWallGfx!: Phaser.GameObjects.Graphics;
  private dioramaFrontGfx!: Phaser.GameObjects.Graphics;
  private dioramaShadowGfx!: Phaser.GameObjects.Graphics;
  private dioramaInnerSlots: ReturnType<typeof setPieceSlots> = [];
  private moveKeys!: MoveKeys;
  /** Mobile touch mode: analog joystick vector + whether a real mouse has aimed (then mouse aim wins over auto-aim). */
  private touchMove = { x: 0, y: 0 };
  private realMouseAim = false;
  private touchAutoAimTarget: number | null = null;
  private touchCursor: { x: number; y: number } | null = null;
  /** End screens (death / victory): time the current end screen (or the moment the victory reward was confirmed) started. */
  private endScreenAt = -1;
  private endWasShown = false;
  private endChoiceWasOpen = false;
  private restartBtns: Phaser.GameObjects.Container[] = [];
  private static readonly END_GRACE_MS = 650;
  private static readonly CLEAR_CHOICE_GRACE_MS = 650;
  private spaceByPhaser = 0;
  private wheelSel = 0; private wheelAcc = 0; private wheelLock = false; private wheelLast = -1e9; private wheelSteps = 0;
  private wheelWeaponBg!: Phaser.GameObjects.Rectangle; private wheelWeaponIcon!: Phaser.GameObjects.Graphics;
  private wheelSelText!: Phaser.GameObjects.Text; private wheelMark!: Phaser.GameObjects.Graphics; private wheelIconFor = '';
  private wheelPop: Phaser.GameObjects.Container | null = null; private wheelPopT = 0;
  private pieceImgs: Phaser.GameObjects.Image[] = [];
  private exitStairsDrawn = false;
  private fadePieces: Phaser.GameObjects.Image[] = [];
  private trapSkinGfx!: Phaser.GameObjects.Graphics;
  private decorLights: Array<{ x: number; y: number; kind: 'lamp' | 'candle' }> = [];

  private minimap!: Phaser.GameObjects.Graphics;


  private heartsGfx!: Phaser.GameObjects.Graphics;
  private heartsDrawnKey = '';
  private hudInfoG!: Phaser.GameObjects.Graphics;
  private hudInfoTextLast = '';

  private cdBar!: Phaser.GameObjects.Rectangle;

  private hudText!: Phaser.GameObjects.Text;

  private banner!: Phaser.GameObjects.Text;

  private bannerLeft = 0;

  private debugText!: Phaser.GameObjects.Text;

  private deathOverlay!: Phaser.GameObjects.Container;

  private debugOn = false;

  private frameCount = 0;

  private minimapRooms = 0;

  private hintBox!: Phaser.GameObjects.Container;
  /** 2026-12-24 (user): the start-room intro box can be closed; remembered for the whole session (scene lives across restarts). */
  private startHintClosed = false;
  private hintCloseBtn!: Phaser.GameObjects.Container;
  private hintChip!: Phaser.GameObjects.Container;
  private readonly hintCloseRect = { x: 400 + 260 - 78, y: 150 - 92 + 6, w: 72, h: 24 };
  private readonly hintChipRect = { x: 10, y: 446, w: 124, h: 24 };
  private pickupUi: Phaser.GameObjects.Container | null = null;
  private pickupUiFor: CardDrop | null = null;
  private pickupRects: Array<{ act: 'take' | 'leave' | 'convert' | 'replace'; i: number; x: number; y: number; w: number; h: number }> = [];

  private signLabels: Phaser.GameObjects.Text[] = [];
  // M3 4.5 expansion visuals
  private xBack!: Phaser.GameObjects.Graphics; private xFront!: Phaser.GameObjects.Graphics; private nightGfx!: Phaser.GameObjects.Graphics;
  private xLabels: Phaser.GameObjects.Text[] = [];
  private inkBadge!: Phaser.GameObjects.Container; private inkBadgeText!: Phaser.GameObjects.Text;
  private promptText!: Phaser.GameObjects.Text;
  private edictRects: Array<{ i: number; dir: number; x: number; y: number; w: number; h: number }> = [];
  private eventRects: Array<{ i: number; id?: string; x: number; y: number; w: number; h: number }> = [];
  private pocketTabRects: Array<{ page: 'pocket' | 'edict'; x: number; y: number; w: number; h: number }> = [];
  private edictDirty = false;

  private doorPulse = 0;

  private doorHintArrow = false;

  constructor() {
    super('Game');
  }

  init(data: { tuning: Tuning }): void {
    this.sim = new GameSim(data.tuning);
  }

  preload(): void {
    this.load.font('Wanjuan UI', `${import.meta.env.BASE_URL}fonts/wanjuan-ui.ttf`, 'truetype');
    // M2.9 hero cutout layers (if anything fails to load the game keeps the M0 square)
    // M2.10: every art file is listed in public/art/manifest.json; the hero layers load once the manifest is in
    const base = import.meta.env.BASE_URL;
    this.load.json('art-manifest', `${base}art/manifest.json`);
    this.load.on('filecomplete-json-art-manifest', (_k: string, _t: string, m: AssetManifest) => {
      for (const l of m.entities.player?.layers ?? []) this.load.image(`hero-${l.name}`, `${base}${l.file}`);
      for (const [id, p] of Object.entries(m.entities.player?.props ?? {})) this.load.image(`hero-prop-${id}`, `${base}${p.file}`);   // M2.12 held items
      // M2.11: every other art file in the manifest (enemy sprites + poses, card faces, items, traps); loaded once, keyed art:<file>
      const files = new Set<string>();
      for (const [k, e] of Object.entries(m.entities)) {
        if (k === 'player' || e.render !== 'sprite') continue;
        for (const l of e.layers ?? []) files.add(l.file);
        for (const f of Object.values(e.poses ?? {})) files.add(f);
      }
      for (const f of files) this.load.image(artKey(f), `${base}${f}`);
      // (applied in create) M2.13: drawn art is downscaled ~2.75x on a canvas that is itself scaled by a fractional FIT factor, so nearest filtering
      // drops / doubles outline pixels (jagged, uneven edges). Linear filtering (as the hero already uses) keeps the outline even;
      // transparent texels carry ink RGB, so the blended edge stays dark, never light.
    });
    this.load.on('loaderror', (f: { key: string }) => { if (f.key.startsWith('hero-') || f.key === 'art-manifest') this.heroLoadFailed = true; });
  }

  create(): void {
    // M3 true high-res: 2x canvas, camera zoom 2 from the top-left, so world / UI coordinates are unchanged (800x480) and
    // vector graphics + text render at full resolution (text is rasterised at RES so it stays crisp, not upscaled)
    this.cameras.main.setOrigin(0, 0).setZoom(RES);
    const addText = this.add.text.bind(this.add);
    (this.add as unknown as { text: typeof addText }).text = (...a: Parameters<typeof addText>) => cacheTextColors(addText(...a).setResolution(RES));
    cachePaperUi(this);
    // M2.13: linear filtering for the drawn art (see preload note)
    for (const key of this.textures.getTextureKeys()) if (key !== '__DEFAULT' && key !== '__MISSING') this.textures.get(key).setFilter(Phaser.Textures.FilterMode.LINEAR);   // M3: linear everywhere (no pixel look)
    const qs = new URLSearchParams(window.location.search);
    this.sim.mode = qs.get('mode') === 'feel' ? 'feel' : 'dungeon';
    const roomParam = qs.get('room');
    if (roomParam && templateById(roomParam)) this.sim.feelTemplateId = roomParam;
    this.sim.urlSeed = parseSeed(qs.get('seed'));
    const wq = qs.get('weapon');
    if (wq && (WEAPON_IDS as string[]).includes(wq)) this.sim.urlWeapon = wq as WeaponId;
    this.sim.codex = loadCodex();
    this.sim.pocket = loadPocket();
    this.sim.meta = loadMeta();
    this.sim.edictSel = clampEdicts(this.sim.meta.edicts);
    const cq = qs.get('clears');
    if (cq !== null && /^\d{1,3}$/.test(cq)) this.sim.clearsOverride = Number(cq);
    try { const raw = window.localStorage.getItem(WEAPONS_KEY); const arr = raw ? (JSON.parse(raw) as unknown) : []; if (Array.isArray(arr)) for (const x of arr) if (typeof x === 'string' && (WEAPON_IDS as string[]).includes(x)) this.sim.weaponsSeen.add(x); } catch { /* private mode */ }
    this.sim.runFloors = this.sim.tuning.run.floors;
    const fl = Number(qs.get('floors'));
    if (Number.isInteger(fl) && fl >= 1 && fl <= 20) this.sim.runFloors = fl;

    this.roomGfx = this.add.graphics().setDepth(0);
    this.xBack = this.add.graphics().setDepth(1.6);
    this.xFront = this.add.graphics().setDepth(18);
    this.nightGfx = this.add.graphics().setDepth(17.5);
    this.propGfx = this.add.graphics().setDepth(1);
    this.ambient = new Ambient(this.add.graphics().setDepth(1.5));   // M3 subtle diegetic ambient (below entities, no filters)
    this.doorGfx = this.add.graphics().setDepth(2);
    this.trapGfx = this.add.graphics().setDepth(2);
    this.trapSkinGfx = this.add.graphics().setDepth(1.95);   // M3 themed trap skins: above the trap art, below every telegraph
    this.statusGfx = this.add.graphics().setDepth(12);
    this.bossGfx = this.add.graphics().setDepth(21);
    this.bossLabel = this.add.text(400, 42, '', { fontFamily: FONT, fontSize: '11px', color: '#f8f0dc', fontStyle: 'bold', stroke: '#2a1d14', strokeThickness: 3 }).setOrigin(0.5).setDepth(22).setVisible(false);
    this.pickupGfx = this.add.graphics().setDepth(3);
    this.fxGfx = this.add.graphics().setDepth(4);
    const hp = qs.get('hero');
    this.heroOverride = hp === 'off' ? false : hp === 'on' ? true : null;
    this.manifest = (this.cache.json.get('art-manifest') as AssetManifest | undefined) ?? EMPTY_MANIFEST;
    const rng = qs.get('simrng') ?? this.sim.tuning.render?.simRng;
    if (rng === 'legacy') this.sim.rngMode = 'legacy';
    const rq = qs.get('render');
    this.renderMode = rq === 'null' || rq === '2d' ? rq : (this.sim.tuning.render?.mode === 'null' ? 'null' : '2d');
    const heroTextures = !this.heroLoadFailed && (this.manifest.entities.player?.layers ?? []).every((l) => this.textures.exists(`hero-${l.name}`)) && !!this.manifest.entities.player?.layers?.length;
    if (this.renderMode === '2d') {
      const aq = qs.get('art');
      this.artOn = aq === 'off' ? false : aq === 'on' ? true : this.sim.tuning.render?.art !== false;
      this.renderer2d = new Renderer2D(this, this.manifest, () => this.sim.tuning, { heroOverride: this.heroOverride, heroTextures, art: this.artOn });
      this.trapSprites = new SpritePool(this, 1.9);
      this.pickupSprites = new SpritePool(this, 3.1);
      this.views = new EntityViews(this.renderer2d);
      this.projectiles = new ProjectileLayer2D(this);
    } else {
      this.views = new EntityViews(new NullRenderer(this.manifest));
    }
    this.sim.bus.on((e) => this.onSimEvent(e));
    this.aimGfx = this.add.graphics().setDepth(7);
    this.slashGfx = this.add.graphics().setDepth(8);
    this.setupViewProjection();
    this.cdBar = this.add.rectangle(0, 0, 24, 3, 0x6ec1e4).setDepth(7).setData('vp', 'label');

    this.add.text(14, 5, 'HP', { fontFamily: FONT, fontSize: '13px', color: '#2d1b10', fontStyle: 'bold' }).setDepth(20);
    this.heartsGfx = this.add.graphics().setDepth(20.5);
    this.hudInfoG = this.add.graphics().setDepth(19.9);
    this.hudText = this.add.text(228, 7, '', { fontFamily: FONT, fontSize: '13px', color: '#2d1b10', fontStyle: 'bold' }).setDepth(20).setPadding(6, 2, 6, 2);
    this.minimap = this.add.graphics().setDepth(21);
    this.banner = this.add.text(400, 120, '', { fontFamily: FONT, fontSize: '26px', color: '#2d1b10', fontStyle: 'bold', backgroundColor: '#fbf5e6f8', stroke: '#f8f3e6', strokeThickness: 2 }).setOrigin(0.5).setPadding(14, 6, 14, 6).setDepth(35).setVisible(false);

    const ovBg = this.add.rectangle(400, 240, 800, 480, 0x18100a, 0.66);
    const ovCard = this.add.graphics();
    paperSheet(ovCard, 184, 152, 432, 196, UI.page, { r: 10, border: 5, shadow: 7, fold: 22, stitch: true });
    paperRibbon(ovCard, 400, 166, 286, 36, UI.indigo);
    const ovTitle = this.add.text(400, 166, '墨海吞噬', { fontFamily: FONT, fontSize: '24px', color: '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5);
    const ovSub = this.add.text(400, 232, '紙貓化作散落的書頁了……', { fontFamily: FONT, fontSize: '19px', color: '#3a2518', fontStyle: 'bold' }).setOrigin(0.5);
    const ovHint = this.add.text(400, 300, 'Press ENTER or SPACE to restart', { fontFamily: FONT, fontSize: '14px', color: '#6b503b' }).setOrigin(0.5);
    this.deathOverlay = this.add.container(0, 0, [ovBg, ovCard, ovTitle, ovSub, ovHint, this.makeRestartButton(400, 300)]).setDepth(45).setVisible(false);
    ovHint.setVisible(false);
    const vBg = this.add.rectangle(400, 240, 800, 480, 0x18100a, 0.72);
    const vCard = this.add.graphics();
    paperSheet(vCard, 126, 86, 548, 334, UI.page, { r: 10, border: 5, shadow: 7, fold: 24, stitch: true });
    paperRibbon(vCard, 400, 108, 250, 44, UI.gold);
    const vTitle = this.add.text(400, 108, '通關！', { fontFamily: FONT, fontSize: '30px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0.5);
    const vSub = this.add.text(400, 174, '館長倒下了，你帶著書頁走出了萬卷迷城', { fontFamily: FONT, fontSize: '19px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0.5);
    this.victoryText = this.add.text(400, 260, '', { fontFamily: FONT, fontSize: '16px', color: '#4a3424', align: 'center', lineSpacing: 6 }).setOrigin(0.5);
    const vHint = this.add.text(400, 380, 'Enter / Space：再來一局（指定口袋與圖鑑會保留）', { fontFamily: FONT, fontSize: '15px', color: '#1d756c', fontStyle: 'bold' }).setOrigin(0.5);
    this.victoryUi = this.add.container(0, 0, [vBg, vCard, vTitle, vSub, this.victoryText, vHint, this.makeRestartButton(400, 378)]).setDepth(46).setVisible(false);
    vHint.setVisible(false);
    this.secHud = this.add.text(780, HUD_ROW2 + 6, '', { fontFamily: FONT, fontSize: '12px', color: '#1d756c', fontStyle: 'bold' }).setOrigin(1, 0.5).setPadding(2, 1, 2, 1).setDepth(20);

    this.stLabel = this.add.text(14, 21, '體力', { fontFamily: FONT, fontSize: '11px', color: '#4a3424', fontStyle: 'bold' }).setDepth(20);
    this.stBg = this.add.rectangle(46, 27, 124, 12, 0xf1e9d6).setOrigin(0, 0.5).setStrokeStyle(2, UI.ink, 0).setDepth(20);
    this.stFill = this.add.rectangle(48, 27, 120, 8, UI.green).setOrigin(0, 0.5).setDepth(21);
    this.stText = this.add.text(175, 27, '', { fontFamily: FONT, fontSize: '11px', color: '#3a2518', fontStyle: 'bold' }).setOrigin(0, 0.5).setDepth(20);
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const x = this.hotX(i), y = HUD_ROW2;
      this.hotBg.push(this.add.rectangle(x, y, 28, 28, UI.slotIn, 0).setStrokeStyle(1.5, UI.edge2, 0).setDepth(20));
      this.hotIcon.push(this.add.text(x, y + 1, '', { fontFamily: FONT, fontSize: '16px', color: '#ffffff' }).setOrigin(0.5).setDepth(21));
      this.hotImg.push(this.add.image(x, y, '__DEFAULT').setDepth(21).setVisible(false));
      this.hotCount.push(this.add.text(x + 13, y + 13, '', { fontFamily: 'monospace', fontSize: '10px', color: '#2d1b10', backgroundColor: '#fbf5e6dd' }).setOrigin(1, 1).setDepth(22));
      this.add.text(x - 13, y - 13, `${i + 1}`, { fontFamily: 'monospace', fontSize: '10px', color: '#5a3f2b' }).setOrigin(0, 0).setDepth(22);
      this.hotCd.push(this.add.rectangle(x - 14, y + 14, 28, 0, 0x000000, 0.65).setOrigin(0, 1).setDepth(23));
    }
    // M2.13: fixed potion slots. Q = HP potion, E = stamina potion (always these keys; the count is the backpack count).
    for (const [kind, key, x] of [['hp', 'Q', 404], ['stamina', 'E', 440]] as Array<['hp' | 'stamina', string, number]>) {
      const y = HUD_ROW2;
      const bg = this.add.rectangle(x, y, 30, 30, UI.slotIn, 0).setStrokeStyle(1.5, UI.edge2, 0).setDepth(20);
      const icon = this.add.text(x, y + 1, '', { fontFamily: FONT, fontSize: '16px', color: '#ffffff' }).setOrigin(0.5).setDepth(21);
      const img = this.add.image(x, y, '__DEFAULT').setDepth(21).setVisible(false);
      const count = this.add.text(x + 14, y + 14, '', { fontFamily: 'monospace', fontSize: '10px', color: '#2d1b10', backgroundColor: '#fbf5e6dd' }).setOrigin(1, 1).setDepth(22);
      this.add.text(x - 14, y - 14, key, { fontFamily: 'monospace', fontSize: '11px', color: '#8a5a10', fontStyle: 'bold' }).setOrigin(0, 0).setDepth(22);
      const cd = this.add.rectangle(x - 15, y + 15, 30, 0, 0x000000, 0.65).setOrigin(0, 1).setDepth(23);
      this.quick[kind] = { bg, icon, img, count, cd };
    }
    // M3: hotkey card slots (R / F / V) above Q / E, and the binder count above the card icons
    ['2', '3', '4'].forEach((key, i) => {   // slot numbers (wheel selection); R / F / V stay as a silent fallback
      const x = 404 + i * 36, y = HUD_ROW1;
      const bg = this.add.rectangle(x, y, 30, 30, UI.slotIn, 0).setStrokeStyle(1.5, UI.edge2, 0).setDepth(20);
      const frame = this.add.image(x, y, '__DEFAULT').setDepth(20.5).setVisible(false);   // M3 origami card frame when a card sits here
      const icon = this.add.text(x, y + 1, '', { fontFamily: FONT, fontSize: '15px', color: '#ffffff' }).setOrigin(0.5).setDepth(21);
      const count = this.add.text(x + 14, y + 14, '', { fontFamily: 'monospace', fontSize: '10px', color: '#2d1b10', backgroundColor: '#fbf5e6dd' }).setOrigin(1, 1).setDepth(22);
      this.add.text(x - 14, y - 14, key, { fontFamily: 'monospace', fontSize: '11px', color: '#31457d', fontStyle: 'bold' }).setOrigin(0, 0).setDepth(22);
      const cd = this.add.rectangle(x - 15, y + 15, 30, 0, 0x000000, 0.65).setOrigin(0, 1).setDepth(23);
      this.cardSlots.push({ frame, bg, icon, count, cd });
    });
    this.add.text(496, HUD_ROW1, '熱鍵卡', { fontFamily: FONT, fontSize: '10px', color: '#5a3f2b', fontStyle: 'bold' }).setOrigin(0, 0.5).setDepth(22);
    // wheel selection HUD: a mini weapon slot "1" left of the card slots, and a bright marker on the selected entry
    this.wheelWeaponBg = this.add.rectangle(368, HUD_ROW1, 30, 30, UI.slotIn, 0).setStrokeStyle(1.5, UI.ink, 0).setDepth(20);
    this.wheelWeaponIcon = this.add.graphics().setDepth(21);
    this.add.text(356, HUD_ROW1 - 12, '1', { fontFamily: FONT, fontSize: '10px', color: '#8a5a10', fontStyle: 'bold' }).setDepth(22);
    this.wheelSelText = this.add.text(534, HUD_ROW1, '', { fontFamily: FONT, fontSize: '10px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0, 0.5).setPadding(2, 0, 2, 0).setDepth(22);
    this.wheelMark = this.add.graphics().setDepth(23);
    this.binderText = this.add.text(20, HUD_ROW2 + 2, '', { fontFamily: FONT, fontSize: '12px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0, 0.5).setDepth(20);
    this.add.text(530, HUD_ROW2 - 20, '道具 1–4', { fontFamily: FONT, fontSize: '9px', color: '#5a3f2b', fontStyle: 'bold' }).setOrigin(0.5).setDepth(22);

    const hintPaper = this.add.graphics();
    // Layered honey-kraft backing + bright cream cardstock sheet + Paper Mario indigo header ribbon
    hintPaper.fillStyle(UI.shadow, 0.34).fillRoundedRect(-272 + 5, -100 + 6, 544, 200, 12);
    hintPaper.fillStyle(UI.edge, 1).fillRoundedRect(-272, -100, 544, 200, 11);
    hintPaper.fillStyle(UI.desk, 1).fillRoundedRect(-268, -96, 536, 192, 9);
    
    paperSheet(hintPaper, -260, -88, 520, 176, UI.page, { r: 7, border: 2, shadow: 0, fold: 20, outline: 1.8 });
    paperRibbon(hintPaper, -18, -74, 240, 30, UI.indigo);
    const hintTitle = this.add.text(-18, -74, '萬卷迷城 · 第 1 層', { fontFamily: FONT, fontSize: '18px', color: '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5);
    const hintKeys = this.add.text(0, -1, 'WASD / 方向鍵   移動      Space / Shift   翻滾\n滑鼠瞄準   左鍵攻擊（按住連擊）   J / Z   鍵盤攻擊\n右鍵 / K   副攻擊（每把武器不同）    踩上台座換武器（每局隨機 3 把）\nTAB 本局卡片    B 背包    Q 補血    E 回體力    1–4 其他道具\n滾輪 切換武器／熱鍵卡    P 指定口袋（選 3 張帶進這局）    C 圖鑑    F3 除錯', { fontFamily: FONT, fontSize: '14px', color: '#3a2518', align: 'center', lineSpacing: 2 }).setOrigin(0.5);
    const hintGoalG = this.add.graphics();
    paperTag(hintGoalG, -148, 58, 296, 26, 0xd8f3ee);
    const hintGoal = this.add.text(0, 71, '▶ 走進發光的門，開始探索 ◀', { fontFamily: FONT, fontSize: '16px', color: '#1a6b63', fontStyle: 'bold' }).setOrigin(0.5);
    const hintCloseG = this.add.graphics();
    paperButton(hintCloseG, 186, -87, 72, 26, UI.gold, { r: 7, border: 2.5, shadow: 2 });
    const hintCloseTx = this.add.text(222, -74, '× 關閉', { fontFamily: FONT, fontSize: '13px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0.5);
    this.hintCloseBtn = this.add.container(0, 0, [hintCloseG, hintCloseTx]);
    this.hintBox = this.add.container(400, 150, [hintPaper, hintGoalG, hintTitle, hintKeys, hintGoal, this.hintCloseBtn]).setDepth(34).setVisible(false);
    const chipG = this.add.graphics();
    paperButton(chipG, 0, 0, this.hintChipRect.w, this.hintChipRect.h, UI.page, { r: 7, border: 2.5, shadow: 2.5 });
    const chipTx = this.add.text(this.hintChipRect.w / 2, this.hintChipRect.h / 2, '？ 操作說明 (H)', { fontFamily: FONT, fontSize: '12px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0.5);
    this.hintChip = this.add.container(this.hintChipRect.x, this.hintChipRect.y, [chipG, chipTx]).setDepth(34).setVisible(false);
    this.inkBadgeText = this.add.text(24, 0, '', { fontFamily: FONT, fontSize: '12px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0, 0.5);
    const inkG = this.add.graphics();
    this.inkBadge = this.add.container(8, 56, [inkG, this.inkBadgeText]).setDepth(20).setVisible(false);
    this.promptText = this.add.text(0, 0, '', { fontFamily: FONT, fontSize: '12px', color: '#f4ecd0', backgroundColor: '#f1e8d4f2' }).setOrigin(0.5, 1).setColor('#3a2a1a').setPadding(4, 1, 4, 1).setDepth(33).setVisible(false).setData('vp', 'label');
    this.tooltip = this.add.text(0, 0, '', { fontFamily: FONT, fontSize: '13px', color: '#3a2a1a', backgroundColor: '#f1e8d4f5', wordWrap: { width: 230, useAdvancedWrap: true } })
      .setPadding(6, 4, 6, 4).setDepth(58).setVisible(false);

    this.debugText = this.add.text(12, 62, '', { fontFamily: 'monospace', fontSize: '11px', color: '#9fffa0', backgroundColor: '#000000' }).setDepth(30).setVisible(false).setResolution(2);

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = kb.addKeys({
      w: K.W, a: K.A, s: K.S, d: K.D, up: K.UP, left: K.LEFT, down: K.DOWN, right: K.RIGHT,
      space: K.SPACE, shift: K.SHIFT,
    }) as Record<string, Phaser.Input.Keyboard.Key>;
    kb.addCapture('SPACE,UP,DOWN,LEFT,RIGHT,F3,TAB');
    // Buffer presses on the key event itself so a very short tap between two frames is never lost.
    // While dead, SPACE restarts instead of dodging.
    const buf = () => Math.max(this.sim.tuning.dodge.inputBufferMs, 1);
    kb.on('keydown-SPACE', (e: KeyboardEvent) => {
      this.spaceByPhaser++;
      if (e.repeat) return;
      if (this.sim.dead || this.sim.won) { this.tryEndRestart(); return; }
      if (this.sim.isPaused()) return;
      this.sim.dodgeBuffer = buf();
    });
    kb.on('keydown-SHIFT', (e: KeyboardEvent) => { if (!e.repeat && !this.sim.dead && !this.sim.isPaused()) this.sim.dodgeBuffer = buf(); });
    const queueAttack = (e: KeyboardEvent) => { if (e.repeat || this.sim.dead || this.sim.isPaused()) return; if (this.wheelSel > 0) { this.sim.useCard(this.wheelSel - 1); return; } this.sim.attackBuffer = buf(); };
    // card choice: 1 / 2 / 3 ; panels: TAB (this run's cards), C (codex), Esc closes panels
    // 1-4: while the card choice is open 1-3 pick a card; in the backpack they assign the selected item; otherwise they use the hotkey item
    const numKey = (i: number) => (e: KeyboardEvent) => { if (!e.repeat) this.numberKey(i); };
    kb.on('keydown-ONE', numKey(0)); kb.on('keydown-TWO', numKey(1)); kb.on('keydown-THREE', numKey(2)); kb.on('keydown-FOUR', numKey(3));
    kb.on('keydown-NUMPAD_ONE', numKey(0)); kb.on('keydown-NUMPAD_TWO', numKey(1)); kb.on('keydown-NUMPAD_THREE', numKey(2)); kb.on('keydown-NUMPAD_FOUR', numKey(3));
    const potionKey = (kind: 'hp' | 'stamina') => (e: KeyboardEvent) => {
      if (e.repeat || this.sim.choice.open || this.sim.bagOpen || this.sim.tabOpen || this.sim.codexOpen) return;
      this.sim.usePotion(kind);
    };
    kb.on('keydown-Q', potionKey('hp'));
    kb.on('keydown-E', potionKey('stamina'));
    // M3: hotkey cards R / F / V; P = 指定口袋 (choose up to 3 指定卡 to start in hand)
    const cardKey = (i: number) => (e: KeyboardEvent) => { if (!e.repeat && !this.sim.choice.open) this.sim.useCard(i); };
    kb.on('keydown-R', cardKey(0)); kb.on('keydown-F', cardKey(1)); kb.on('keydown-V', cardKey(2));
    kb.on('keydown-P', (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (this.sim.edictOpen) { this.closeExpansionPanels(); return; }
      // near the 借閱櫃台 in the start room, P opens the 禁書令 panel (4.5.4); elsewhere P stays the 指定口袋
      if (this.sim.nearCounter() && !this.sim.pocketOpen && !this.sim.choice.open) { this.openEdicts(); return; }
      this.togglePanel('pocket');
    });
    kb.on('keydown-G', (e: KeyboardEvent) => { if (!e.repeat) { if (this.sim.eventOpen) this.closeExpansionPanels(); else this.sim.interact(); } });
    kb.on('keydown-B', (e: KeyboardEvent) => { if (!e.repeat) this.togglePanel('bag'); });
    kb.on('keydown-I', (e: KeyboardEvent) => { if (!e.repeat) this.togglePanel('bag'); });
    kb.on('keydown-TAB', (e: KeyboardEvent) => { e.preventDefault(); if (!e.repeat) this.togglePanel('tab'); });
    kb.on('keydown-C', (e: KeyboardEvent) => { if (!e.repeat) this.togglePanel('codex'); });
    const codexNav = (d: number) => (e: KeyboardEvent) => { if (!e.repeat && this.sim.codexOpen) this.setCodexPage(this.codexPage + d); };
    kb.on('keydown-LEFT', codexNav(-1)); kb.on('keydown-RIGHT', codexNav(1)); kb.on('keydown-A', codexNav(-1)); kb.on('keydown-D', codexNav(1));
    kb.on('keydown-ESC', () => { if (this.sim.pickupOffer) { this.sim.leavePickup(); return; } if (this.startHintVisible() && !this.sim.isPaused()) { this.startHintClosed = true; return; } if (this.sim.edictOpen || this.sim.eventOpen) { this.closeExpansionPanels(); return; } if (this.sim.tabOpen || this.sim.codexOpen || this.sim.bagOpen || this.sim.pocketOpen) this.togglePanel(null); });
    kb.on('keydown-H', (e: KeyboardEvent) => { if (!e.repeat && this.startHintAvailable()) this.startHintClosed = !this.startHintClosed; });
    kb.on('keydown-K', (e: KeyboardEvent) => { if (!e.repeat && !this.sim.dead && !this.sim.isPaused()) { this.sim.keyK = true; this.sim.secBuffer = buf(); } });
    kb.on('keyup-K', () => { this.sim.keyK = false; });
    kb.on('keydown-J', queueAttack);
    kb.on('keydown-Z', queueAttack);
    // mouse: moving = aim (full 360°); left button = attack; holding it repeats at the cooldown (tuning.attack.holdRepeat)
    const readCursor = (p: Phaser.Input.Pointer) => {
      // mobile: a finger on the canvas still positions the cursor for panel / pickup hit tests, but never takes over aiming
      if (mobileTouch.enabled && p.wasTouch) {
        const w = this.cameras.main.getWorldPoint(p.x, p.y);
        const u = this.sim.isPaused() ? { x: w.x, y: w.y } : unproj(w.x, w.y);
        this.touchCursor = { x: u.x, y: u.y };
        if (this.sim.isPaused()) this.sim.cursorWorld = { x: u.x, y: u.y };
        return;
      }
      if (mobileTouch.enabled) this.realMouseAim = true;
      const w = this.cameras.main.getWorldPoint(p.x, p.y);
      // 3/4 view: panels are flat 2D (screen coords); in play the pointer is mapped back onto the tilted floor (exact inverse)
      const u = this.sim.isPaused() ? { x: w.x, y: w.y } : unproj(w.x, w.y);
      this.sim.cursorWorld = { x: u.x, y: u.y };
      this.sim.mouseSeen = true;
    };
    this.input.on('pointermove', readCursor);
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      readCursor(p);
      {
        // HUD buttons are flat 2D: test the un-projected screen point (game units)
        const w = this.cameras.main.getWorldPoint(p.x, p.y);
        if (p.button === 0 && this.startHintVisible() && this.inRect(w, this.hintCloseRect)) { this.startHintClosed = true; return; }
        if (p.button === 0 && this.startHintChipVisible() && this.inRect(w, this.hintChipRect)) { this.startHintClosed = false; return; }
      }
      if ((this.sim.dead || this.sim.won) && !this.sim.choice.open) {
        const w = this.cameras.main.getWorldPoint(p.x, p.y);
        const cy = this.sim.won ? 378 : 300;
        if (p.button === 0 && this.inRect(w, this.restartBtnRect(cy))) this.tryEndRestart();
        return;
      }
      if (this.sim.isPaused()) {
        if (this.sim.pickupOffer) { if (p.button === 0) this.pickupClick(); return; }
        if (this.sim.bagOpen) { this.bagPointer(p.button); return; }
        if (this.sim.codexOpen) { this.codexClick(); return; }
        if (this.sim.edictOpen) { this.edictClick(); return; }
        if (this.sim.eventOpen) { this.eventClick(); return; }
        if (this.sim.pocketOpen) { this.pocketClick(); return; }
        if (p.button === 0 && this.sim.choice.open) {
          const w = this.sim.cursorWorld!;
          const i = this.choiceCards.findIndex((c) => w.x >= c.x && w.x <= c.x + c.w && w.y >= c.y && w.y <= c.y + c.h);
          if (this.choiceInGrace()) { this.choiceIgnoredInputs++; return; }
          if (i >= 0) { this.selectChoice(i); return; }
          if (this.inRect(w, this.choiceConfirmRect)) this.confirmChoice();
        }
        return;
      }
      if (p.button === 2) { if (!this.sim.dead) { this.sim.rightDown = true; this.sim.secBuffer = buf(); } return; }
      if (p.button !== 0) return;
      if (this.wheelSel > 0 && !this.sim.dead) { this.sim.useCard(this.wheelSel - 1); return; }   // wheel-selected hotkey card: the attack button uses it
      this.sim.mouseDown = true;
      if (!this.sim.dead) this.sim.attackBuffer = buf();
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => { if (p.button === 0 && this.sim.bagOpen) this.bagRelease(); if (p.button === 0) this.sim.mouseDown = false; if (p.button === 2) this.sim.rightDown = false; });
    this.input.on('pointerupoutside', () => { this.sim.mouseDown = false; this.sim.rightDown = false; });
    this.input.on('gameout', () => { this.sim.mouseDown = false; this.sim.rightDown = false; });
    const canvas = this.game.canvas;
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); this.contextMenuPrevented++; }, true);
    canvas.style.touchAction = 'none';
    canvas.style.userSelect = 'none';

    const toggleDebug = (e: KeyboardEvent) => { if (e.repeat) return; this.debugOn = !this.debugOn; };
    kb.on('keydown-F3', toggleDebug);
    kb.on('keydown-BACKTICK', toggleDebug);
    kb.on('keydown-F2', (e: KeyboardEvent) => { if (!e.repeat) this.reloadTuning(); });
    kb.on('keydown-ENTER', (e: KeyboardEvent) => { if (e.repeat) return; if (this.sim.choice.open) { this.confirmChoice(); return; } if (this.sim.dead || this.sim.won) this.tryEndRestart(); });
    kb.addCapture('ENTER');

    window.__GAME_TEST__ = {
      teleportPlayer: (x, y) => { this.sim.px = x; this.sim.py = y; },
      teleportEnemy: (x, y) => { const e = this.sim.enemies[0]; if (e) { e.x = x; e.y = y; } },
      setEnemyChase: (on) => { this.sim.enemyChase = on; },
      reset: () => this.sim.restart(),
      proj: (x: number, y: number) => proj(x, y),
      unproj: (sx: number, sy: number) => unproj(sx, sy),
      generate: (seed, floor) => generateFloor(seed, floor),
      checkLayout: (seed, floor) => checkLayout(generateFloor(seed, floor)),
      validateTemplates: () => TEMPLATES.map((t) => ({ id: t.id, errors: validateTemplate(t) })),
      gotoRoom: (id, fromDir) => { if (this.sim.mode === 'dungeon' && this.sim.layout.rooms[id]) this.sim.enterRoom(id, fromDir ?? this.sim.anyDoorDir(id)); },
      killAllEnemies: () => { for (const e of [...this.sim.enemies]) this.sim.damageEnemy(e, 999, 0, 0); },
      spawnEnemy: (type: string, x: number, y: number) => this.sim.spawnEnemy(type, x, y, 0),
      hitEnemyIdx: (i: number, dmg = 0.1) => { const e = this.sim.enemies[i]; if (e) this.sim.damageEnemy(e, dmg, 1, 0); },   // a normal player hit (default knockback + stun)
      shieldInfo: () => this.sim.enemies.map((e) => ({ id: e.id, type: e.type, shieldHits: e.shieldHits ?? null, st: e.st, tele: !!e.tele })),
      combatTuning: () => ({ costs: { ...this.sim.tuning.stamina.costs }, walkDrainPerSec: this.sim.tuning.stamina.walkDrainPerSec, max: this.sim.tuning.stamina.max, regenPerSec: this.sim.tuning.stamina.regenPerSec, windups: Object.fromEntries(Object.entries(this.sim.tuning.enemyTypes).map(([k, d]) => [k, { windupMs: d.windupMs ?? null, slamWindupMs: d.slamWindupMs ?? null, ringWindupMs: d.ringWindupMs ?? null, fuseMs: d.fuseMs ?? null }])), bossMinTelegraphMs: this.sim.tuning.feel.boss.minTelegraphMs, bossAddTelegraphMs: this.sim.bossAddCfg().telegraphMs }),
      clearEnemies: () => this.sim.clearEnemies(),
      setHp: (hp) => { this.sim.hp = Math.max(1, Math.min(this.sim.maxHp(), hp)); },
      setFloor: (n) => { if (this.sim.mode === 'dungeon') { this.sim.closeChoiceUi(); this.sim.resetPlayerTimers(); this.sim.startFloor(Math.max(1, n)); } },
      god: (on) => { this.sim.godMode = on; },
      bot: (on) => { this.sim.botOn = on; if (!on) { this.sim.botDir = { x: 0, y: 0 }; this.sim.mouseDown = false; } },
      simulate: (maxMs, until = 'cleared') => this.simulate(maxMs, until),
      spawnTyped: (type, x, y) => this.sim.spawnEnemy(type, x, y, 0),
      forceTonic: (v) => { this.sim.tonicForce = v; },
      setStamina: (v) => { this.sim.stamina = Math.max(0, Math.min(this.sim.tuning.stamina.max, v)); this.sim.staminaIdle = 0; this.sim.updateExhausted(); },
      giveItem: (id, n = 1) => this.sim.addItem(id, n),
      dropItem: (id, x, y) => { this.sim.itemDrops.push({ roomId: this.sim.roomId, x, y, itemId: id }); },
      dropCard: (id: string, x: number, y: number) => { this.sim.drops.push({ roomId: this.sim.roomId, x, y, cardId: id }); },
      roomGrid: () => this.sim.grid.map((r) => r.join('')),
      exitStairsDrawn: () => this.exitStairsDrawn, pieceVisibility: () => this.pieceImgs.map((im) => ({ key: im.texture.key, visible: im.visible, alpha: im.alpha })), decorPieces: () => this.pieceImgs.map((im) => ({ key: im.texture.key, px: im.x, dw: im.displayWidth, ox: im.originX, ...(im.getData('simBounds') as { x: number; y: number; w: number; h: number }) })),
      useSlot: (i) => this.sim.useHotkey(i),
      assignSlot: (i, id) => { this.sim.hotbar[i] = id; },
      openBag: () => this.togglePanel('bag'),
      applyStatus: (id, ms) => { this.sim.inflictPlayer(id as StatusId, ms); },
      applyEnemyStatus: (i, id, ms) => { const e = this.sim.enemies[i]; if (e) this.sim.applyEnemyStatus(e, id as StatusId, ms); },
      clearStatus: () => { this.sim.pst.clear(); this.sim.stunLeft = 0; this.sim.ward = 0; this.sim.stunImmune = 0; },
      spawnTrap: (kind, c, r, o) => this.sim.spawnTrapAt(kind as TrapKind, c, r, o),
      clearTraps: () => { this.sim.floorTraps = []; this.sim.arrows = []; },
      trapPlan: (seed, floor) => generateFloor(seed, floor).rooms.map((rm) => {
        const t = templateById(rm.templateId)!;
        const traps = rm.type === 'combat' ? planTraps(seed, floor, rm.id, t, this.sim.tuning.traps) : [];
        return { roomId: rm.id, type: rm.type, template: t.id, traps, errors: validateTraps(t, traps, this.sim.tuning.traps), rows: t.rows, entries: DIRS.map((d) => entryTile(d)) };
      }),
      placeEnemy: (i, x, y) => { const e = this.sim.enemies[i]; if (e) { e.x = x; e.y = y; e.lx = x; e.ly = y; } },
      resetCooldowns: () => { this.sim.attackCd = 0; this.sim.secCd = 0; this.sim.cooldownLeft = 0; this.sim.dodgeCharges = this.sim.stats.dodgeCharges; },
      setCodexPage: (n) => this.setCodexPage(n),
      botBlind: (on) => { this.sim.botBlind = on; },
      damageEnemyIdx: (i, dmg, style) => { const e = this.sim.enemies[i]; if (e) { this.sim.popNext = (style as PopStyle) ?? 'hit'; this.sim.damageEnemy(e, dmg, 0, 0, 0, 0); } },
      giveCard: (id) => this.sim.giveCard(id, false),
      runScenario: (floors = 3) => runScenario({ ...simApi(this.sim), simulate: (maxMs, until) => this.simulate(maxMs, until) }, floors),
      fingerprint: () => fingerprint(this.sim),
      simDump: (all?: boolean) => simDump(this.sim, all),
      eventCounts: () => ({ ...this.sim.bus.counts }) as Record<string, number>,
      setWeapon: (id) => { if ((WEAPON_IDS as string[]).includes(id) || id === 'practice') this.sim.setWeapon(id as WeaponSlot, false); },
      openChoice: (offers) => this.sim.openChoice('test', offers ?? rollOffer(this.sim.seed, this.sim.floor, this.sim.roomId, 'test', this.sim.tuning.cards.offerWeights)),
      pickChoice: (i) => this.sim.pickChoice(i),
      clearCodex: () => { this.sim.codex.clear(); saveCodex(this.sim.codex); },
      setPocket: (owned: string[], carry: string[] | null = null) => { this.sim.pocket = { owned: [...owned], carry: carry ? [...carry] : null }; savePocket(this.sim.pocket); },
      reloadPocket: () => { this.sim.pocket = loadPocket(); },
      toggleCarry: (id: string) => this.sim.toggleCarry(id),
      useCard: (i: number) => this.sim.useCard(i),
      forceVictory: () => this.sim.victory(),
      openPocket: () => this.togglePanel('pocket'),
      resetCards: () => { this.sim.owned.clear(); this.sim.refreshStats(); },
      allCards: () => CARDS.map((c) => ({ id: c.id, name: c.name, rarity: c.rarity, desc: c.desc, tags: c.tags })),
      rollOffer: (seed, floor, roomId, source) => rollOffer(seed, floor, roomId, source, source === 'guardian' ? this.sim.tuning.cards.guardianWeights : this.sim.tuning.cards.offerWeights),
      exitTile: () => this.sim.findMarker('X'),
      pageTile: () => this.sim.findMarker('T'),
      // M3 4.5 expansion hooks
      setClears: (n: number | null) => { this.sim.clearsOverride = n; },
      setGold: (n: number) => { this.sim.gold = n; },
      setMeta: (m: Partial<{ clears: number; bestInk: number }>) => { this.sim.meta = { ...loadMeta(), ...m }; saveMeta(this.sim.meta); this.sim.clearsOverride = null; },
      setEdicts: (lv: number[]) => { this.sim.edictSel = clampEdicts(lv); this.sim.meta.edicts = [...this.sim.edictSel]; saveMeta(this.sim.meta); },
      openEdicts: () => this.openEdicts(),
      closeExpansion: () => this.closeExpansionPanels(),
      interact: () => this.sim.interact(),
      buyShop: (i: number) => this.sim.buyShop(i),
      exchangeCard: (id: string) => this.sim.exchangeCard(id),
      openSealed: () => this.sim.openSealed(),
      expansionInfo: () => this.expansionInfo(),
      makeElite: (i: number, affix: 'thick' | 'wet') => { const e = this.sim.enemies[i]; if (e) this.sim.makeElite(e, affix); },
      setFloorMs: (ms: number) => { this.sim.floorMs = ms; },
    };

    this.sim.restart();
    this.moveKeys = new MoveKeys();
    if (mobileTouch.enabled) this.setupMobileTouch();
    drawHudTray(this.add.graphics().setDepth(19), HUD_STRIP);
    // bookmark-tab / paper-card frames behind the HUD slots (depth < 20: decoration only)
    const slotG = this.add.graphics().setDepth(19.7);
    paperSlot(slotG, 368, HUD_ROW1, 30, 30, { tab: true, tabColor: UI.gold });
    const tabCols = [UI.indigo, UI.teal, UI.sky];
    for (let i = 0; i < 3; i++) paperSlot(slotG, 404 + i * 36, HUD_ROW1, 30, 30, { tab: true, tabColor: tabCols[i] });
    for (const x of [404, 440]) paperSlot(slotG, x, HUD_ROW2, 30, 30);
    for (let i = 0; i < HOTBAR_SLOTS; i++) paperSlot(slotG, this.hotX(i), HUD_ROW2, 28, 28);
    // top-left player HP / stamina: bright Paper Mario cream cardstock status plaque
    const hpG = this.add.graphics().setDepth(19.9);
    tiltedSticker(hpG, 6, 3, 212, 36, UI.page, -1.2, { r: 9, border: 4, shadow: 5, outline: 2.3, fold: 12 });
    // mouse-wheel cycling (2026-12-17): weapon + up to 3 hotkey cards, one way, empty slots skipped; either wheel direction = next
    const cv = this.game.canvas;
    cv.addEventListener('wheel', (e: WheelEvent) => {
      e.preventDefault();
      if (this.sim.isPaused() || this.sim.dead || this.sim.won) return;
      const now = performance.now();
      const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      const gap = now - this.wheelLast; this.wheelLast = now;
      if (this.wheelLock) { if (gap < 140) return; this.wheelLock = false; this.wheelAcc = 0; }   // tail of the same notch / trackpad gesture
      if (gap > 140) this.wheelAcc = 0;
      if (Math.sign(d) !== Math.sign(this.wheelAcc)) this.wheelAcc = 0;
      this.wheelAcc += d;
      if (Math.abs(this.wheelAcc) < 30) return;                               // small trackpad deltas add up to one notch
      this.wheelAcc = 0; this.wheelLock = true;
      this.cycleWheel();
    }, { passive: false });
    this.publish(true);
  }

  /** Papercraft restart button drawn on the death / victory overlays. */
  private makeRestartButton(cx: number, cy: number): Phaser.GameObjects.Container {
    const g = this.add.graphics();
    paperButton(g, -90, -19, 180, 38, UI.gold, { r: 9, border: 3.5, shadow: 4 });
    const t = this.add.text(0, -1, '再來一局', { fontFamily: FONT, fontSize: '19px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0.5);
    const c = this.add.container(cx, cy, [g, t]);
    this.restartBtns.push(c);
    return c;
  }

  private restartBtnRect(cy: number) { return { x: 400 - 90, y: cy - 19, w: 180, h: 38 }; }

  /** Restart from an end screen only when no reward selection is pending and after a short grace period. */
  private tryEndRestart(): boolean {
    if (!(this.sim.dead || this.sim.won) || this.sim.choice.open) return false;
    if (this.endScreenAt < 0 || this.time.now - this.endScreenAt < GameScene.END_GRACE_MS) return false;
    this.sim.restart();
    return true;
  }

  private trackEndScreen(): void {
    const end = this.sim.dead || this.sim.won;
    if (end && !this.endWasShown) this.endScreenAt = this.time.now;
    if (end && this.sim.won && this.endChoiceWasOpen && !this.sim.choice.open) this.endScreenAt = this.time.now;
    if (!end) this.endScreenAt = -1;
    this.endWasShown = end;
    this.endChoiceWasOpen = end && this.sim.choice.open;
    for (const b of this.restartBtns) {
      const ready = end && !this.sim.choice.open && this.endScreenAt >= 0 && this.time.now - this.endScreenAt >= GameScene.END_GRACE_MS;
      b.setAlpha(ready ? 1 : 0.55);
    }
  }

  /** Mobile auto-aim: nearest active living enemy in the room; none -> aim follows the facing (last joystick direction). */
  private updateTouchAutoAim(): void {
    if (this.realMouseAim || this.sim.isPaused()) return;
    let best: { id: number; x: number; y: number } | null = null, bd = Infinity;
    for (const e of this.sim.enemies) {
      if (e.hp <= 0 || e.spawnLeft > 0) continue;
      const d = Math.hypot(e.x - this.sim.px, e.y - this.sim.py);
      if (d < bd) { bd = d; best = e; }
    }
    if (best && bd > 1) {
      this.sim.cursorWorld = { x: best.x, y: best.y };
      this.sim.mouseSeen = true;
      this.touchAutoAimTarget = best.id;
    } else {
      this.sim.mouseSeen = false;
      this.touchAutoAimTarget = null;
    }
  }

  private setupMobileTouch(): void {
    const buf = () => Math.max(this.sim.tuning.dodge.inputBufferMs, 1);
    const sim = this.sim;
    mobileTouch.attach({
      move: (x, y) => { this.touchMove = { x, y }; },
      attack: (down) => {
        if (!down) { sim.mouseDown = false; return; }
        if (sim.choice.open) return;   // victory reward pending: never restart / skip
        if (sim.dead || sim.won) { this.tryEndRestart(); return; }
        if (sim.isPaused()) return;
        this.updateTouchAutoAim();
        if (this.wheelSel > 0) { sim.useCard(this.wheelSel - 1); return; }
        sim.mouseDown = true;
        sim.attackBuffer = buf();
      },
      secondary: (down) => {
        if (!down) { sim.rightDown = false; return; }
        if (sim.dead || sim.isPaused()) return;
        this.updateTouchAutoAim();
        sim.rightDown = true; sim.secBuffer = buf();
      },
      dodge: () => {
        if (sim.choice.open) return;
        if (sim.dead || sim.won) { this.tryEndRestart(); return; }
        if (sim.isPaused()) return;
        sim.dodgeBuffer = buf();
      },
      cycle: () => { if (sim.isPaused() || sim.dead || sim.won) return; this.cycleWheel(); },
      potion: (kind) => {
        if (sim.choice.open || sim.bagOpen || sim.tabOpen || sim.codexOpen) return;
        sim.usePotion(kind);
      },
      interact: () => {
        if (sim.pickupOffer) { sim.leavePickup(); return; }
        if (sim.choice.open) return;   // card rewards need the explicit confirm button (no accidental confirm)
        if (sim.edictOpen || sim.eventOpen) { this.closeExpansionPanels(); return; }
        if (sim.tabOpen || sim.codexOpen || sim.bagOpen || sim.pocketOpen) { this.togglePanel(null); return; }
        if (sim.dead || sim.won) { this.tryEndRestart(); return; }
        sim.interact();
      },
      panel: (which) => { if (sim.pickupOffer) return; this.togglePanel(which); },
      help: () => { if (this.startHintAvailable()) this.startHintClosed = !this.startHintClosed; },
      status: () => ({ hpPotions: sim.bag.count('hp'), staminaPotions: sim.bag.count('stamina'), wheelSel: this.wheelSel, paused: sim.isPaused() }),
    }, () => this.scale.refresh());
    (window as unknown as { __MOBILE_TEST__?: unknown }).__MOBILE_TEST__ = {
      enabled: true, portrait: () => mobileTouch.isPortrait(), vector: () => mobileTouch.vector(),
      autoAimTarget: () => this.touchAutoAimTarget, realMouseAim: () => this.realMouseAim, touchMove: () => ({ ...this.touchMove }),
    };
  }

  update(_time: number, deltaMs: number): void {
    // host input -> sim (raw axes; the sim normalises, the bot overrides)
    this.sim.keyDir = this.moveKeys.dir();
    if (mobileTouch.enabled) {
      const k = this.sim.keyDir;
      if (k.x === 0 && k.y === 0 && (this.touchMove.x !== 0 || this.touchMove.y !== 0)) this.sim.keyDir = { ...this.touchMove };
      this.sim.analogInput = true;
      this.updateTouchAutoAim();
    }
    // Space fallback: the same window-level tracker sees Space even if Phaser's keyboard plugin dropped the event
    // (it ignores events whose defaultPrevented is set). Phaser's own handler stays; a press seen by both counts once.
    const sp = this.moveKeys.takeSpacePresses();
    if (sp > 0 && this.spaceByPhaser === 0) {
      if (this.sim.dead || this.sim.won) this.tryEndRestart();
      else if (!this.sim.isPaused()) this.sim.dodgeBuffer = Math.max(this.sim.tuning.dodge.inputBufferMs, 1);
    }
    this.spaceByPhaser = 0;
    if (this.wheelSel > 0 && !this.sim.cardHot[this.wheelSel - 1]) this.wheelSel = 0;   // selected card used up -> back to the weapon
    if (this.wheelSel > 0) this.sim.mouseDown = false;                                   // holding the button must not swing the weapon while a card is selected   // own code-based tracker (src/view/moveKeys.ts): lost keyups can no longer stick a direction
    this.frameCount++;
    this.trackEndScreen();
    this.present(this.sim.step(deltaMs), Math.min(deltaMs, 50));
  }

  /** M3 3/4 view: tall art fades (alpha 0.3) whenever the cat, an enemy, a bolt, a pickup or an active / warning trap or
   *  telegraph is behind it, so characters and telegraphs are never hidden. View only. */
  private fadeTallArt(): void {
    if (!this.fadePieces.length) return;
    const pts: Array<{ x: number; y: number; r: number }> = [{ x: this.sim.px, y: this.sim.py, r: 16 }];
    for (const e of this.sim.enemies) pts.push({ x: e.x, y: e.y, r: (e.tele ? Math.max(e.tele.len, e.tele.r) : 0) + 18 });
    for (const b of this.sim.bolts) pts.push({ x: b.x, y: b.y, r: 10 });
    for (const t of this.sim.floorTraps) if (t.phase === 'warn' || t.phase === 'active' || t.kind === 'pool') pts.push({ x: t.x, y: t.y, r: t.kind === 'vent' ? this.sim.tuning.traps.vent.radiusPx : 16 * (t.size ?? 1) });
    for (const im of this.fadePieces) {
      const sb = im.getData('simBounds') as { x: number; y: number; w: number; h: number };
      const b = { x: sb.x, y: sb.y, right: sb.x + sb.w, bottom: sb.y + sb.h };
      const hit = pts.some((p) => p.x + p.r > b.x && p.x - p.r < b.right && p.y + p.r > b.y && p.y - p.r < b.bottom);
      const want = hit ? 0.3 : 1;
      im.setAlpha(im.alpha + (want - im.alpha) * 0.35);
    }
  }

  /** Present one simulated frame exactly like the pre-M2.10 scene did on each of update()'s paths. */
  private present(r: StepResult, dtMs: number): void {
    this.flushPendingHit();
    if (r !== 'won' && r !== 'paused') this.bannerLeft = Math.max(0, this.bannerLeft - dtMs);
    if (r !== 'dead') this.renderUi();
    this.fadeTallArt();
    this.updateWheelPop(16.7);
    this.ambient?.update(r === 'paused' ? 0 : dtMs, floorTheme(this.sim.mode, this.sim.floor), this.decorLights, COLS * TILE, ROWS * TILE, this.sim.quiet);
    this.render();
    this.publish(false);
  }


  private showBanner(text: string): void {
    this.banner.setText(text);
    this.bannerLeft = 1200;
  }

  /** Tiny WebAudio blip (no asset files). Silent when the browser has no audio or is not allowed to start it yet. */
  private beep(freq: number, ms: number, type: OscillatorType = 'square', vol = 0.04, slideTo?: number): void {
    if (this.sim.quiet) return;
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.audio = this.audio ?? new AC();
      const ctx = this.audio;
      if (ctx.state === 'suspended') void ctx.resume();
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, ctx.currentTime);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + ms / 1000);
      g.gain.setValueAtTime(vol, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
      o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + ms / 1000 + 0.02);
    } catch { /* audio is optional */ }
  }

  private renderStaminaHud(): void {
    const st = this.sim.tuning.stamina;
    const frac = Phaser.Math.Clamp(this.sim.stamina / st.max, 0, 1);
    const flash = this.sim.staminaFlash > 0;
    const sh = flash ? (Math.floor(this.sim.staminaFlash / 45) % 2 ? 2 : -2) : 0;
    this.stBg.setX(46 + sh).setStrokeStyle(flash ? 2.5 : 1.6, flash ? UI.amber : UI.ink, flash ? 1 : 0);
    this.stFill.setX(48 + sh).setSize(120 * frac, 8).setFillStyle(this.sim.exhausted || frac <= 0.2 ? UI.amber : frac <= 0.4 ? UI.gold : UI.green);
    this.stLabel.setColor(this.sim.exhausted ? '#74552c' : '#3a2518');
    this.stText.setText(this.sim.exhausted ? '喘息中' : `${Math.round(this.sim.stamina)}`).setColor(this.sim.exhausted ? '#74552c' : '#3a2518');
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const id = this.sim.hotbar[i], def = id ? itemById(id) : undefined, n = id ? this.sim.bag.count(id) : 0;
      this.hotIcon[i].setText(def ? def.icon : '').setColor(def ? def.color : '#ffffff').setAlpha(n > 0 ? 1 : 0.35);
      const art = id ? this.itemArt(id) : null, im = this.hotImg[i];
      if (im) {
        im.setVisible(!!art);
        if (art) { if (im.texture.key !== artKey(art)) im.setTexture(artKey(art)); im.setScale(24 / Math.max(im.width, im.height)).setAlpha(n > 0 ? 1 : 0.35); }
        this.hotIcon[i].setVisible(!art);
      }
      this.hotCount[i].setText(def ? `${n}` : '').setVisible(!!def);
      const f = this.sim.hotFlash[i];
      this.hotBg[i].setStrokeStyle(f.ms > 0 ? 3 : 2, f.ms > 0 ? paperUiInt(f.color) : def && n > 0 ? paperUiInt(cssToInt(def.color)) : UI.edge2, f.ms > 0 ? 1 : def && n > 0 ? 0.9 : 0);
      this.hotCd[i].setSize(28, def ? 28 * Phaser.Math.Clamp(this.sim.useCd / Math.max(1, this.sim.tuning.items.useCooldownMs), 0, 1) : 0);
    }
    for (const kind of ['hp', 'stamina'] as Array<'hp' | 'stamina'>) {
      const q = this.quick[kind]; if (!q) continue;
      const def = itemById(kind)!, n = this.sim.bag.count(kind);
      q.icon.setText(def.icon).setColor(def.color).setAlpha(n > 0 ? 1 : 0.35);
      const art = this.itemArt(kind);
      q.img.setVisible(!!art);
      if (art) { if (q.img.texture.key !== artKey(art)) q.img.setTexture(artKey(art)); q.img.setScale(25 / Math.max(q.img.width, q.img.height)).setAlpha(n > 0 ? 1 : 0.35); }
      q.icon.setVisible(!art);
      q.count.setText(`${n}`);
      const f = this.sim.quickFlash[kind];
      q.bg.setStrokeStyle(f.ms > 0 ? 3 : 2, f.ms > 0 ? paperUiInt(f.color) : n > 0 ? paperUiInt(cssToInt(def.color)) : UI.edge2, f.ms > 0 || n > 0 ? 1 : 0);
      q.cd.setSize(30, 30 * Phaser.Math.Clamp(this.sim.useCd / Math.max(1, this.sim.tuning.items.useCooldownMs), 0, 1));
    }
    this.cardSlots.forEach((slot, i) => {
      const id = this.sim.cardHot[i] ?? null, c = id ? cardById(id) : undefined;
      slot.icon.setText(c ? c.icon : '').setColor(c ? RARITY_CSS[c.rarity] : '#ffffff');
      slot.count.setText(c ? `${this.sim.cardUses.get(id!) ?? 0}` : '').setVisible(!!c);
      const f = this.sim.cardHotFlash[i];
      const fk = c ? this.cardFrame('slot', c) : null;
      slot.frame.setVisible(!!fk);
      if (fk && slot.frame.texture.key !== fk) slot.frame.setTexture(fk).setDisplaySize(33, 33);
      const flashing = !!(f && f.ms > 0);
      slot.bg.setStrokeStyle(flashing ? 3 : 2, flashing ? paperUiInt(f!.color) : c ? RARITY_COLOR[c.rarity] : UI.edge2, fk && !flashing ? 0 : c || flashing ? 1 : 0).setFillStyle(0x1c1528, 0);
      slot.cd.setSize(30, c ? 30 * Phaser.Math.Clamp(this.sim.cardCd / Math.max(1, this.sim.tuning.cards.cardUseCooldownMs ?? 350), 0, 1) : 0);
    });
    this.drawWheelHud();
    if (this.binderText) {
      const n = this.sim.binderCount(), max = this.sim.binderMax();
      this.binderText.setText(`收藏冊 ${n}/${max}`).setColor(n >= max ? '#74552c' : '#2d1b10').setVisible(this.sim.mode === 'dungeon');
    }
  }

  private hotX(i: number): number { return 530 + (i - 1.5) * 34; }

  private numberKey(i: number): void {
    if (this.sim.choice.open) { if (this.choiceInGrace()) this.choiceIgnoredInputs++; else if (i < this.sim.choice.offers.length) this.selectChoice(i); return; }
    if (this.sim.bagOpen) { this.bagKeyAssign(i); return; }
    if (this.sim.tabOpen || this.sim.codexOpen || this.sim.dead || this.sim.won) return;
    this.sim.useHotkey(i);
  }

  private hitBagRect(): { kind: 'stack' | 'hot'; i: number; id: string | null } | undefined {
    const w = this.sim.cursorWorld;
    return w ? this.bagRects.find((q) => w.x >= q.x && w.x <= q.x + q.w && w.y >= q.y && w.y <= q.y + q.h) : undefined;
  }

  private bagKeyAssign(i: number): void {
    const hov = this.hitBagRect();
    const id = this.sim.bagSel ?? (hov?.kind === 'stack' ? hov.id : null);
    if (i >= HOTBAR_SLOTS) return;
    if (!id) { this.sim.hotFlash[i] = { ms: 300, color: 0x74552c }; return; }
    this.sim.bagSel = id;
    this.sim.assignHot(i, id);
  }

  private bagPointer(button: number): void {
    const r = this.hitBagRect();
    if (!r) { if (button === 0) { this.sim.bagSel = null; this.refreshBag(); } return; }
    if (r.kind === 'stack') {
      if (button === 2) this.sim.useItem(r.id!, this.sim.hotbar.indexOf(r.id!));
      else if (button === 0) { this.sim.bagSel = r.id; this.bagDrag = true; }
    } else if (button === 2) {
      this.sim.hotbar[r.i] = null;
    } else if (button === 0) {
      if (this.sim.bagSel) this.sim.assignHot(r.i, this.sim.bagSel); else this.sim.bagSel = this.sim.hotbar[r.i];
    }
    this.refreshBag();
  }

  /** Mouse released over a hotkey slot while dragging an item = assign (drag & drop). */
  private bagRelease(): void {
    if (!this.bagDrag) return;
    this.bagDrag = false;
    const r = this.hitBagRect();
    if (r && r.kind === 'hot' && this.sim.bagSel) this.sim.assignHot(r.i, this.sim.bagSel);
  }

  private refreshBag(): void {
    if (!this.sim.bagOpen) return;
    this.panelUi?.destroy();
    this.buildBagPanel();
  }

  private itemInfoText(id: string): string {
    const def = itemById(id);
    if (!def) return '';
    return `${def.icon} ${def.name}    持有 ${this.sim.bag.count(id)}\n${itemEffectText(def, this.sim.tuning.items.types[id].amount, this.sim.tuning.items.types[id].cleanse)}    ${def.flavor}`;
  }

  private buildBagPanel(): void {
    const it = this.sim.tuning.items;
    const items: Phaser.GameObjects.GameObject[] = [];
    this.bagRects = [];
    items.push(this.add.rectangle(400, 230, 760, 416, UI.page, 0.98).setStrokeStyle(2, UI.ink, 0));
    const bagRib = this.add.graphics(); paperRibbon(bagRib, 400, 34, 170, 30, UI.indigo); items.push(bagRib);
    items.push(this.add.text(400, 34, '背包', { fontFamily: FONT, fontSize: '19px', color: '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5));
    items.push(this.add.text(400, 62, `格數 ${this.sim.bag.slotsUsed()} / ${it.backpackSlots}    每格最多 ${it.stackCap} 個    體力 ${Math.round(this.sim.stamina)} / ${this.sim.tuning.stamina.max}`, { fontFamily: FONT, fontSize: '13px', color: '#4a3424', fontStyle: 'bold' }).setOrigin(0.5));
    const stacks = this.sim.bag.stacks();
    const bagG = this.add.graphics(); items.push(bagG);
    const cw = 78, gap = 8, cols = 6, x0 = 400 - (cols * (cw + gap) - gap) / 2;
    for (let i = 0; i < it.backpackSlots; i++) {
      const x = x0 + (i % cols) * (cw + gap), y = 80 + Math.floor(i / cols) * (cw + gap);
      const st = stacks[i], def = st ? itemById(st.id) : undefined;
      const sel = !!st && this.sim.bagSel === st.id;
      const col = def ? paperUiInt(cssToInt(def.color)) : 0x3a3248;
      paperSheet(bagG, x, y, cw, cw, st ? UI.page : UI.slotLight, { r: 6, border: 2, shadow: 2, outline: sel ? 3 : 1.5 });
      if (sel) bagG.lineStyle(3, UI.gold, 1).strokeRoundedRect(x - 2, y - 2, cw + 4, cw + 4, 7);
      else if (st) bagG.lineStyle(2, col, 0.9).strokeRoundedRect(x + 1, y + 1, cw - 2, cw - 2, 5);
      if (st && def) {
        const art = this.itemArt(st.id);
        if (art) items.push(this.add.image(x + cw / 2, y + 28, artKey(art)).setDisplaySize(42, 42));
        else items.push(this.add.text(x + cw / 2, y + 28, def.icon, { fontFamily: FONT, fontSize: '30px', color: def.color }).setOrigin(0.5));
        items.push(this.add.text(x + cw / 2, y + 56, def.name, { fontFamily: FONT, fontSize: '11px', color: '#3a2518', fontStyle: 'bold' }).setOrigin(0.5));
        items.push(this.add.text(x + cw - 5, y + 4, `×${st.count}`, { fontFamily: FONT, fontSize: '12px', color: '#2d1b10', fontStyle: 'bold', backgroundColor: '#f3e7cc' }).setOrigin(1, 0).setPadding(3, 0, 3, 0));
        this.bagRects.push({ kind: 'stack', i, id: st.id, x, y, w: cw, h: cw });
      }
    }
    items.push(this.add.text(400, 252, '快捷欄（遊戲中按 1–4 使用；補血固定 Q、回體力固定 E）', { fontFamily: FONT, fontSize: '14px', color: '#2c4a8a', fontStyle: 'bold' }).setOrigin(0.5));
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const hw = 84, x = 400 + (i - 1.5) * (hw + 14) - hw / 2, y = 270;
      const id = this.sim.hotbar[i], def = id ? itemById(id) : undefined, n = id ? this.sim.bag.count(id) : 0;
      paperSheet(bagG, x, y, hw, 80, def ? UI.page : UI.slotLight, { r: 6, border: 2, shadow: 2, outline: 1.5 });
      if (def) bagG.lineStyle(2.2, paperUiInt(cssToInt(def.color)), 0.9).strokeRoundedRect(x + 1, y + 1, hw - 2, 78, 5);
      items.push(this.add.text(x + 6, y + 4, `[ ${i + 1} ]`, { fontFamily: FONT, fontSize: '13px', color: '#3a2518', fontStyle: 'bold' }));
      if (def) {
        const art = this.itemArt(id!);
        if (art) items.push(this.add.image(x + hw / 2, y + 36, artKey(art)).setDisplaySize(40, 40).setAlpha(n > 0 ? 1 : 0.35));
        else items.push(this.add.text(x + hw / 2, y + 36, def.icon, { fontFamily: FONT, fontSize: '28px', color: def.color }).setOrigin(0.5).setAlpha(n > 0 ? 1 : 0.35));
        items.push(this.add.text(x + hw / 2, y + 64, `${def.name} ×${n}`, { fontFamily: FONT, fontSize: '11px', color: '#3a2518', fontStyle: 'bold' }).setOrigin(0.5));
      } else items.push(this.add.text(x + hw / 2, y + 40, '空', { fontFamily: FONT, fontSize: '16px', color: '#8f7b62', fontStyle: 'bold' }).setOrigin(0.5));
      this.bagRects.push({ kind: 'hot', i, id: id ?? null, x, y, w: hw, h: 80 });
    }
    this.bagInfo = this.add.text(400, 360, '', { fontFamily: FONT, fontSize: '14px', color: '#3a2518', fontStyle: 'bold', align: 'center', lineSpacing: 5, wordWrap: { width: 700, useAdvancedWrap: true } }).setOrigin(0.5, 0);
    items.push(this.bagInfo);
    items.push(this.add.text(400, 424, 'B / I / Esc 關閉    左鍵點選或拖曳到快捷欄    右鍵：使用（快捷欄上右鍵：清空）', { fontFamily: FONT, fontSize: '12px', color: '#6b503b', fontStyle: 'bold' }).setOrigin(0.5));
    this.panelUi = this.add.container(0, 0, items).setDepth(62);
    dressPaperPanels(this, this.panelUi);
  }

  private itemArt(id: string): string | null {
    if (!this.artOn) return null;
    const f = this.manifest.entities[`item:${id}`]?.layers?.[0]?.file;
    return f && this.textures.exists(artKey(f)) ? f : null;
  }

  /** M2.11 card-face illustration file from the manifest (null = art off / missing -> glyph). */
  private cardArt(id: string): string | null {
    if (!this.artOn) return null;
    const f = this.manifest.entities[`card:${id}`]?.layers?.[0]?.file;
    return f && this.textures.exists(artKey(f)) ? f : null;
  }

  private drawItemGlyph(g: Phaser.GameObjects.Graphics, id: string, x: number, y: number, bob: number): void {
    const def = itemById(id);
    if (!def) return;
    const col0 = cssToInt(def.color), col = col0 === 0xe0504a ? 0xd89a3c : col0, big = id.endsWith('_large'), s = big ? 1.3 : 1, yy = y + bob;
    groundShadow(g, x, y + 11, 22 * s, 6.5, 0.32);
    g.fillStyle(col, 0.16 + 0.08 * Math.sin(this.time.now / 200)).fillCircle(x, y, 17 * s);
    if (def.kind === 'hp') {
      g.fillStyle(0x2a1a30, 1).fillRect(x - 7 * s, yy - 4 * s, 14 * s, 13 * s);
      g.fillStyle(col, 1).fillRect(x - 5 * s, yy - 1 * s, 10 * s, 9 * s);
      g.fillStyle(0xd8d0c0, 1).fillRect(x - 3 * s, yy - 9 * s, 6 * s, 6 * s);
      g.fillStyle(0x8a5a2a, 1).fillRect(x - 3 * s, yy - 11 * s, 6 * s, 3 * s);
    } else if (def.kind === 'cleanse') {
      if (id === 'cleanse_small') {
        g.fillStyle(0xf4ecd0, 1).fillRect(x - 5, yy - 10, 10, 18);                 // a bookmark with a green leaf
        g.fillStyle(col, 1).fillTriangle(x - 4, yy + 8, x + 4, yy + 8, x, yy + 2).fillCircle(x, yy - 3, 4);
        g.lineStyle(1, 0x2a5a20, 1).lineBetween(x, yy - 6, x, yy);
      } else {
        g.fillStyle(0xe8f4ff, 0.9).fillRect(x - 6, yy - 3, 12, 11).fillRect(x - 3, yy - 8, 6, 5); // a clear vial with a bright drop
        g.fillStyle(col, 1).fillCircle(x, yy + 3, 3.5);
        g.lineStyle(1, 0xffffff, 1).lineBetween(x - 9, yy - 8, x - 6, yy - 5).lineBetween(x + 9, yy - 8, x + 6, yy - 5);
      }
    } else if (!big) {
      g.fillStyle(col, 1).fillRect(x - 4, yy - 10, 8, 17).fillTriangle(x - 4, yy + 7, x + 4, yy + 7, x, yy + 1);
      g.fillStyle(0x1a1420, 1).fillTriangle(x - 4, yy + 7, x + 4, yy + 7, x, yy + 2);
      g.fillStyle(0xf4ecd0, 1).fillRect(x - 1, yy - 8, 2, 6);
    } else {
      g.fillStyle(0xe8e0d0, 1).fillRect(x - 8, yy - 4, 16, 11);
      g.fillStyle(col, 1).fillRect(x - 6, yy - 2, 12, 5);
      g.lineStyle(2, 0xe8e0d0, 1).strokeCircle(x + 9, yy + 1, 4);
      g.lineStyle(2, col, 0.8).lineBetween(x - 3, yy - 6, x - 1, yy - 11).lineBetween(x + 3, yy - 6, x + 5, yy - 12);
    }
  }

  /** Step the simulation without rendering (balance sims). Stops when the room is cleared / the player dies / the run is won. */
  private simulate(maxMs: number, until: 'cleared' | 'dead' | 'won'): { elapsedMs: number; cleared: boolean } {
    const res = this.sim.simulate(maxMs, until, (r, dt) => { this.frameCount++; this.present(r, dt); });
    this.render(); this.publish(false);
    return res;
  }


  private closeChoiceUi(): void {
    this.choiceUi?.destroy();
    this.choiceUi = null;
    this.choiceSel = -1;
    this.choiceConfirmBtn = null;
    this.choiceCards = [];
  }

  /** M3 card art: origami paper frame texture for a card (shape = face | tile | slot | row), null if not loaded. */
  private cardFrame(shape: 'face' | 'tile' | 'slot' | 'row', c: { kind?: string } & Parameters<typeof cardCat>[0]): string | null {
    const k = artKey(`art/cards/frames/${shape}-${c.kind === 'designated' ? 'designated' : 'normal'}-${cardCat(c)}.png`);
    return this.textures.exists(k) ? k : null;
  }

  private choiceInGrace(): boolean { return this.time.now - this.choiceOpenedAt < (this.sim.choice.source === 'clear' ? GameScene.CLEAR_CHOICE_GRACE_MS : GameScene.CHOICE_GRACE_MS); }

  private selectChoice(i: number): void {
    if (!this.sim.choice.open || i < 0 || i >= this.sim.choice.offers.length) return;
    this.choiceSel = i;
    this.refreshChoiceSelection();
  }

  private confirmChoice(): void {
    if (!this.sim.choice.open) return;
    if (this.choiceInGrace()) { this.choiceIgnoredInputs++; return; }
    if (this.choiceSel < 0) return;   // nothing selected: the muted button does nothing
    this.sim.pickChoice(this.choiceSel);
  }

  private refreshChoiceSelection(): void {
    this.choiceCards.forEach((c, k) => { const on = k === this.choiceSel; c.sel?.setVisible(on); c.badge?.setVisible(on); (c.badge?.getData('bg') as Phaser.GameObjects.Rectangle | undefined)?.setVisible(on); });
    const on = this.choiceSel >= 0, b = this.choiceConfirmBtn;
    if (b) {
      b.bg.setFillStyle(on ? UI.gold : UI.slotLight, 1).setStrokeStyle(on ? 3 : 2, UI.ink, 0);
      b.label.setText(on ? '確認選擇（Enter）' : '請先點選一張卡片').setColor(on ? '#2d1b10' : '#7a624a');
    }
  }

  private buildChoiceUi(): void {
    this.choiceUi?.destroy();
    this.choiceCards = [];
    this.choiceSel = -1;
    this.choiceOpenedAt = this.time.now;
    this.choiceIgnoredInputs = 0;
    const items: Phaser.GameObjects.GameObject[] = [];
    items.push(this.add.rectangle(400, 240, 800, 480, 0x18100a, 0.68));
    // Paper Mario kraft board + bright cream cardstock panel + header ribbon
    const chG = this.add.graphics();
    chG.fillStyle(UI.shadow, 0.34).fillRoundedRect(26 + 5, 30 + 6, 748, 444, 14);
    chG.fillStyle(UI.edge, 1).fillRoundedRect(26, 30, 748, 444, 13);
    chG.fillStyle(UI.desk, 1).fillRoundedRect(30, 34, 740, 436, 11);
    paperSheet(chG, 38, 42, 724, 420, UI.page, { r: 8, border: 2, shadow: 0, fold: 22, outline: 1.8 });
    const isClear = this.sim.choice.source === 'clear';
    paperRibbon(chG, 400, 66, isClear ? 560 : 410, 34, isClear ? UI.gold : UI.indigo);
    items.push(chG);
    const title = isClear ? '通關獎勵：選 1 張指定卡放進指定口袋（永久保留）' : this.sim.choice.source === 'guardian' ? '守門者倒下了：選一張書頁卡' : this.sim.choice.source === 'treasure' ? '寶物房的書頁：選一張書頁卡' : '選一張書頁卡';
    items.push(this.add.text(400, 66, title, { fontFamily: FONT, fontSize: isClear ? '19px' : '21px', color: isClear ? '#2d1b10' : '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5));
    this.sim.choice.offers.forEach((id, i) => {
      const c = cardById(id)!;
      const cx = 400 + (i - 1) * 232, cy = 250, w = 204, h = 262;
      const col = RARITY_COLOR[c.rarity];
      const pal = CAT_COLOR[c.kind === 'designated' ? 'designated' : cardCat(c)] ?? CAT_COLOR.buff;
      const bg = this.add.rectangle(cx, cy, w + 10, h + 10, 0x000000, 0).setStrokeStyle(3, col, 0);
      items.push(bg);
      const cardG = this.add.graphics();
      paperCardFace(cardG, cx, cy, w, h, cardCat(c), c.kind === 'designated');
      cardG.fillStyle(UI.slotLight, 1).fillCircle(cx, cy - 64, 35);
      cardG.fillStyle(UI.shadow, 0.16).fillCircle(cx + 1, cy - 63, 35);
      cardG.fillStyle(UI.slotLight, 1).fillCircle(cx, cy - 64, 35);
      items.push(cardG);
      items.push(this.add.text(cx, cy - h / 2 + 17, `${c.kind === 'designated' ? '★指定卡' : '一般卡'} · ${CAT_LABEL[cardCat(c)]} · ${RARITY_LABEL[c.rarity]}`, { fontFamily: FONT, fontSize: '12px', color: c.kind === 'designated' ? '#2d1b10' : '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5));
      items.push(this.add.text(cx - w / 2 + 10, cy - h / 2 + 34, `No.${String(c.no ?? 0).padStart(3, '0')}`, { fontFamily: FONT, fontSize: '10px', color: '#7a624a', fontStyle: 'bold' }));
      const art = this.cardArt(c.id);
      if (art) items.push(this.add.image(cx, cy - 64, artKey(art)).setDisplaySize(58, 58));
      else items.push(this.add.text(cx, cy - 64, c.icon, { fontFamily: FONT, fontSize: '34px', color: pal.css, fontStyle: 'bold' }).setOrigin(0.5));
      items.push(this.add.text(cx, cy - 16, c.name, { fontFamily: FONT, fontSize: '20px', color: pal.css, fontStyle: 'bold' }).setOrigin(0.5));
      items.push(this.add.text(cx, cy + 8, c.desc, { fontFamily: FONT, fontSize: '13px', color: '#3a2518', align: 'center', lineSpacing: 3, wordWrap: { width: w - 26, useAdvancedWrap: true } }).setOrigin(0.5, 0));
      const have = this.sim.owned.get(id) ?? 0;
      items.push(this.add.text(cx, cy + h / 2 - 36, c.kind === 'designated' ? '永久保留・每張只能擁有一次' : c.active ? `熱鍵卡（滾輪切換後左鍵使用）・${c.active.uses} 次` : have ? `已擁有 ×${have}（可疊加）` : this.sim.codex.has(id) ? '' : '✦ 新卡！', { fontFamily: FONT, fontSize: '11px', color: have ? '#6b503b' : '#1a756c', fontStyle: 'bold' }).setOrigin(0.5));
      items.push(this.add.text(cx, cy + h / 2 - 16, `[ ${i + 1} ]`, { fontFamily: FONT, fontSize: '14px', color: '#3a2518', fontStyle: 'bold' }).setOrigin(0.5));
      // selection highlight: bold gold die-cut frame + 已選擇 sticker pill
      const selR = this.add.rectangle(cx, cy, w + 16, h + 16, 0x000000, 0).setStrokeStyle(5, UI.gold, 1).setVisible(false);
      items.push(selR);
      const badgeBg = this.add.rectangle(cx, cy - h / 2 - 15, 80, 24, UI.gold, 1).setStrokeStyle(2.5, UI.ink, 0).setVisible(false);
      const badge = this.add.text(cx, cy - h / 2 - 15, '★ 已選擇', { fontFamily: FONT, fontSize: '13px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0.5).setVisible(false);
      items.push(badgeBg, badge);
      badge.setData('bg', badgeBg);
      this.choiceCards.push({ bg, x: cx - w / 2, y: cy - h / 2, w, h, color: col, framed: true, sel: selR, badge });
    });
    const bw = 236, bh = 40, bx = 400, by = 418;
    const cbg = this.add.rectangle(bx, by, bw, bh, UI.slotLight, 1).setStrokeStyle(2.5, UI.ink, 0);
    const clabel = this.add.text(bx, by, '請先點選一張卡片', { fontFamily: FONT, fontSize: '16px', color: '#7a624a', fontStyle: 'bold' }).setOrigin(0.5);
    items.push(cbg, clabel);
    this.choiceConfirmBtn = { bg: cbg, label: clabel };
    this.choiceConfirmRect = { x: bx - bw / 2, y: by - bh / 2, w: bw, h: bh };
    items.push(this.add.text(400, 452, '先點擊卡片，或按 1 / 2 / 3 選取，再按「確認選擇」或 Enter 確定（選擇時遊戲暫停）', { fontFamily: FONT, fontSize: '13px', color: '#5a3f2b', fontStyle: 'bold' }).setOrigin(0.5));
    this.choiceUi = this.add.container(0, 0, items).setDepth(60);
    dressPaperPanels(this, this.choiceUi);
    this.refreshChoiceSelection();
  }

  /** TAB = this run's cards + synergies; C = codex (圖鑑). Both pause the game. null closes. */
  private togglePanel(which: 'tab' | 'codex' | 'bag' | 'pocket' | null): void {
    if (which && this.sim.choice.open) return;
    if (which === 'bag' && (this.sim.dead || this.sim.won)) return;
    if (this.sim.edictOpen || this.sim.eventOpen) this.closeExpansionPanels();
    const wasTab = this.sim.tabOpen, wasCodex = this.sim.codexOpen, wasBag = this.sim.bagOpen, wasPocket = this.sim.pocketOpen;
    this.sim.pocketOpen = which === 'pocket' && !wasPocket;
    this.pocketRects = [];
    this.sim.tabOpen = which === 'tab' && !wasTab;
    this.sim.codexOpen = which === 'codex' && !wasCodex;
    this.sim.bagOpen = which === 'bag' && !wasBag;
    this.panelUi?.destroy();
    this.panelUi = null;
    if (!this.sim.bagOpen) { this.sim.bagSel = null; this.bagDrag = false; this.bagRects = []; this.bagInfo = null; }
    if (this.sim.tabOpen) this.buildTabPanel();
    if (this.sim.codexOpen) { if (!wasCodex) this.codexPage = 0; this.buildCodexPanel(); }
    if (this.sim.bagOpen) this.buildBagPanel();
    if (this.sim.pocketOpen) this.buildPocketPanel();
    // closing the 指定口袋 in the floor-1 start room (before leaving it) restarts so the new hand applies right away
    if (wasPocket && !this.sim.pocketOpen && this.pocketDirty && this.canApplyCarryNow()) { this.pocketDirty = false; this.sim.restart(); }
    if (this.sim.tabOpen || this.sim.codexOpen || this.sim.bagOpen || this.sim.pocketOpen) { this.sim.mouseDown = false; this.sim.attackBuffer = 0; }
  }

  private pocketDirty = false;
  private canApplyCarryNow(): boolean {
    return this.sim.mode === 'dungeon' && this.sim.floor === 1 && !this.sim.leftStartOnce && !this.sim.dead && !this.sim.won;
  }

  /** M3 指定口袋: every 指定卡 won so far (no cap); click to choose up to carryMax to start in hand. */
  private buildPocketPanel(): void {
    this.panelUi?.destroy();
    const items: Phaser.GameObjects.GameObject[] = [];
    const max = this.sim.carryMax();
    const carry = carriedCards(this.sim.pocket, max);
    items.push(this.add.rectangle(400, 240, 760, 440, UI.page, 0.98).setStrokeStyle(2, UI.ink, 0));
    const pkRib = this.add.graphics(); paperRibbon(pkRib, 400, 40, 380, 32, UI.gold); items.push(pkRib);
    items.push(this.add.text(400, 40, `指定口袋（永久保留）  ${this.sim.pocket.owned.length} 張`, { fontFamily: FONT, fontSize: '19px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0.5));
    items.push(this.add.text(400, 70, `點選最多 ${max} 張「攜帶」：開局時放進手上（佔收藏冊 ${this.sim.binderMax()} 格中的格子）。每次通關選 1 張新的指定卡。`, { fontFamily: FONT, fontSize: '13px', color: '#4a3424', fontStyle: 'bold' }).setOrigin(0.5));
    if (!this.sim.pocket.owned.length) items.push(this.add.text(400, 210, '還沒有指定卡。\n通關一次，就能從 3 張指定卡中選 1 張永久保留。\n死亡不會失去已經拿到的指定卡。', { fontFamily: FONT, fontSize: '16px', color: '#6b503b', align: 'center', lineSpacing: 6 }).setOrigin(0.5));
    const cw = 172, chh = 74, cols = 4;   // tile frames are drawn for exactly this size (art/cards/build_card_frames.py)
    this.sim.pocket.owned.forEach((id, i) => {
      const c = cardById(id); if (!c) return;
      const x = 400 - (cols * (cw + 14) - 14) / 2 + (i % cols) * (cw + 14), y = 94 + Math.floor(i / cols) * (chh + 14);
      const on = carry.includes(id);
      const fr = this.cardFrame('tile', c);
      if (fr) {
        if (on) items.push(this.add.rectangle(x + cw / 2, y + chh / 2, cw + 12, chh + 12, 0x7fffd4, 0.12).setStrokeStyle(3, 0x7fffd4));   // carried: teal glow ring outside the paper border
        items.push(this.add.image(x + cw / 2, y + chh / 2, fr).setDisplaySize(cw + 6, chh + 6));
      } else items.push(this.add.rectangle(x + cw / 2, y + chh / 2, cw, chh, on ? 0x2a2238 : 0x1c1528, 1).setStrokeStyle(on ? 4 : 2, on ? 0x7fffd4 : RARITY_COLOR[c.rarity]));
      // the name sits on the coloured header band: cream text with a dark outline reads on every category colour; rarity = small gem
      items.push(this.add.text(x + 8, y + 5, `${c.icon} ${c.name}`, { fontFamily: FONT, fontSize: '14px', color: '#fff6e0', fontStyle: 'bold', stroke: '#140c1c', strokeThickness: 3 }));
      items.push(this.add.circle(x + 7, y + chh - 9, 3.5, RARITY_COLOR[c.rarity], 1).setStrokeStyle(1, 0x140c1c));
      items.push(this.add.text(x + cw - 6 - (c.kind === 'designated' ? 14 : 18), y + 7, CAT_LABEL[cardCat(c)], { fontFamily: FONT, fontSize: '10px', color: '#f4ecd0' }).setOrigin(1, 0));
      items.push(this.add.text(x + 8, y + 27, wrapCjk(c.desc, cw - 16, 11), { fontFamily: FONT, fontSize: '11px', color: '#e8dcc0', lineSpacing: 2 }).setCrop(0, 0, (cw - 14) * RES, 32 * RES));
      items.push(this.add.text(x + cw - 6, y + chh - 6, on ? '✔ 攜帶' : '', { fontFamily: FONT, fontSize: '11px', color: '#7fffd4', fontStyle: 'bold' }).setOrigin(1, 1));
      this.pocketRects.push({ id, x, y, w: cw, h: chh });
    });
    const note = this.canApplyCarryNow() ? '在第 1 層起點房間關閉面板會立即重新開局，套用新的手牌' : '更改會在下一局開始時生效';
    items.push(this.add.text(400, 426, `已選攜帶 ${carry.length}/${max}    ${note}`, { fontFamily: FONT, fontSize: '13px', color: '#1a756c', fontStyle: 'bold' }).setOrigin(0.5));
    items.push(this.add.text(400, 446, 'P / Esc 關閉    （攜帶上限可在 tuning.cards.carryMax 調整）', { fontFamily: FONT, fontSize: '11px', color: '#6b503b' }).setOrigin(0.5));
    this.pocketTabRects = [];
    if (this.sim.edictsUnlocked()) {
      const edTabG = this.add.graphics(); paperButton(edTabG, 630, 27, 120, 26, UI.indigo, { r: 6, border: 2, shadow: 2 }); items.push(edTabG);
      items.push(this.add.text(690, 40, '禁書令 ▸', { fontFamily: FONT, fontSize: '13px', color: '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5));
      this.pocketTabRects.push({ page: 'edict', x: 630, y: 27, w: 120, h: 26 });
    }
    this.panelUi = this.add.container(0, 0, items).setDepth(62);
    dressPaperPanels(this, this.panelUi);
  }

  private pocketClick(): void {
    const w = this.sim.cursorWorld; if (!w) return;
    if (this.pocketTabRects.some((r) => w.x >= r.x && w.x <= r.x + r.w && w.y >= r.y && w.y <= r.y + r.h)) {
      this.togglePanel(null);
      this.openEdicts();
      return;
    }
    const hit = this.pocketRects.find((r) => w.x >= r.x && w.x <= r.x + r.w && w.y >= r.y && w.y <= r.y + r.h);
    if (!hit) return;
    this.sim.toggleCarry(hit.id);
    this.pocketDirty = true;
    this.buildPocketPanel();
  }

  private buildTabPanel(): void {
    const items: Phaser.GameObjects.GameObject[] = [];
    items.push(this.add.rectangle(400, 240, 760, 440, UI.page, 0.98).setStrokeStyle(2, UI.ink, 0));
    const tabRib = this.add.graphics(); paperRibbon(tabRib, 400, 40, 500, 32, UI.teal); items.push(tabRib);
    items.push(this.add.text(400, 40, `本局的收藏冊  ${this.sim.binderCount()}/${this.sim.binderMax()}（一般卡在這局結束時消失）`, { fontFamily: FONT, fontSize: '18px', color: '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5));
    items.push(this.add.text(400, 70, `武器：${this.sim.weaponName(this.sim.weaponId)}    墨錠 ${this.sim.gold}    擊倒 ${this.sim.kills}    翻滾次數 ${this.sim.stats.dodgeCharges}    護盾 ${this.sim.shield}`, { fontFamily: FONT, fontSize: '13px', color: '#4a3424', fontStyle: 'bold' }).setOrigin(0.5));
    const owned = [...this.sim.owned.entries()];
    if (!owned.length) items.push(this.add.text(400, 134, '還沒有書頁卡。清除戰鬥房、寶物房與守門者可以拿到。', { fontFamily: FONT, fontSize: '15px', color: '#6b503b' }).setOrigin(0.5));
    const rowG = this.add.graphics(); items.push(rowG);
    owned.forEach(([id, n], i) => {
      const c = cardById(id)!;
      const col = i % 2, row = Math.floor(i / 2);
      const x = 36 + col * 370, y = 94 + row * 28;
      const pal = CAT_COLOR[c.kind === 'designated' ? 'designated' : cardCat(c)] ?? CAT_COLOR.buff;
      paperSheet(rowG, x, y - 2, 356, 23, UI.slotLight, { r: 5, border: 1.5, shadow: 1.5, outline: 1.4 });
      rowG.fillStyle(pal.main, 1).fillRoundedRect(x + 2, y, 6, 19, 2);
      items.push(this.add.text(x + 12, y + 1, `${c.kind === 'designated' ? '★' : ''}${c.icon} ${c.name}${n > 1 ? ` ×${n}` : ''}${c.active ? `（${this.sim.cardUses.get(id) ?? 0} 次）` : ''}`, { fontFamily: FONT, fontSize: '13px', color: pal.css, fontStyle: 'bold' }));
      items.push(this.add.text(x + 128, y + 2, c.desc, { fontFamily: FONT, fontSize: '11px', color: '#3a2518', fixedWidth: 222 }).setCrop(0, 0, (222) * RES, 19 * RES));
    });
    const sy = 94 + Math.max(1, Math.ceil(owned.length / 2)) * 28 + 14;
    items.push(this.add.text(40, sy, '✦ 組合效果', { fontFamily: FONT, fontSize: '15px', color: '#2c4a8a', fontStyle: 'bold' }));
    SYNERGIES.forEach((syn, i) => {
      const on = this.sim.stats.synergies.includes(syn.id);
      const need = syn.requires.map((g) => g.map((id) => cardById(id)?.name ?? id).join(' 或 ')).join(' + ');
      items.push(this.add.text(40, sy + 24 + i * 22, `${on ? '●' : '○'} ${syn.name}：${syn.desc}（${need}）`, { fontFamily: FONT, fontSize: '13px', color: on ? '#1a756c' : '#7a624a', fontStyle: on ? 'bold' : 'normal' }));
    });
    items.push(this.add.text(400, 446, 'TAB / Esc 關閉    C 圖鑑', { fontFamily: FONT, fontSize: '13px', color: '#6b503b', fontStyle: 'bold' }).setOrigin(0.5));
    this.panelUi = this.add.container(0, 0, items).setDepth(62);
    dressPaperPanels(this, this.panelUi);
  }

  private setCodexPage(n: number): void {
    const pages = 5;
    this.codexPage = ((n % pages) + pages) % pages;
    if (this.sim.codexOpen) { this.panelUi?.destroy(); this.panelUi = null; this.buildCodexPanel(); }
  }

  private codexClick(): void {
    const w = this.sim.cursorWorld;
    const t = w ? this.codexTabs.find((q) => w.x >= q.x && w.x <= q.x + q.w && w.y >= q.y && w.y <= q.y + q.h) : undefined;
    if (t) this.setCodexPage(t.page);
  }

  private buildCodexPanel(): void {
    const items: Phaser.GameObjects.GameObject[] = [];
    items.push(this.add.rectangle(400, 240, 780, 460, UI.page, 0.98).setStrokeStyle(2, UI.ink, 0));
    const got = CARDS.filter((c) => this.sim.codex.has(c.id)).length;
    const wGot = WEAPON_IDS.filter((w) => this.sim.weaponsSeen.has(w)).length;
    items.push(this.add.text(30, 16, `圖鑑  卡片 ${got}/${CARDS.length}  武器 ${wGot}/${WEAPON_IDS.length}`, { fontFamily: FONT, fontSize: '16px', color: '#2c4a8a', fontStyle: 'bold' }));
    const tabs = ['卡片 1/2', '卡片 2/2', '武器', '狀態・陷阱', '敵人'];
    this.codexTabs = [];
    const tabG = this.add.graphics(); items.push(tabG);
    tabs.forEach((label, i) => {
      const w = 88, x = 784 - (tabs.length - i) * (w + 5) + 5, y = 12, on = i === this.codexPage;
      paperButton(tabG, x, y, w, 26, on ? UI.gold : UI.slotLight, { r: 6, border: 2, shadow: on ? 2.5 : 1 });
      items.push(this.add.text(x + w / 2, y + 13, label, { fontFamily: FONT, fontSize: '13px', color: '#2d1b10', fontStyle: on ? 'bold' : 'normal' }).setOrigin(0.5));
      this.codexTabs.push({ page: i, x, y, w, h: 26 });
    });
    if (this.codexPage >= 2) { this.buildCodexExtra(items); this.panelUi = this.add.container(0, 0, items).setDepth(62);
    dressPaperPanels(this, this.panelUi); return; }
    const cols = 5, cw = 150, ch = 98, per = 20, first = this.codexPage * per;
    const cellG = this.add.graphics(); items.push(cellG);
    CARDS.slice(first, first + per).forEach((c, k) => {
      const i = k;
      const x = 400 - (cols * cw) / 2 + (i % cols) * cw + 4, y = 52 + Math.floor(i / cols) * ch;
      const known = this.sim.codex.has(c.id);
      const pal = CAT_COLOR[c.kind === 'designated' ? 'designated' : cardCat(c)] ?? CAT_COLOR.buff;
      paperSheet(cellG, x + 2, y + 2, cw - 12, ch - 12, known ? UI.page : UI.slotLight, { r: 6, border: 2, shadow: 2, outline: 1.5 });
      if (known) {
        cellG.fillStyle(pal.main, 1).fillRoundedRect(x + 4, y + 4, cw - 16, 20, { tl: 4, tr: 4, bl: 1, br: 1 });
        items.push(this.add.text(x + 8, y + 6, `${c.kind === 'designated' ? '★' : ''}${c.icon} ${c.name}`, { fontFamily: FONT, fontSize: '12px', color: c.kind === 'designated' ? '#2d1b10' : '#fbf5e6', fontStyle: 'bold' }));
        items.push(this.add.text(x + 8, y + 27, c.desc, { fontFamily: FONT, fontSize: '11px', color: '#3a2518', lineSpacing: 1, wordWrap: { width: cw - 22, useAdvancedWrap: true } }).setCrop(0, 0, (cw - 22) * RES, 56 * RES));
      } else {
        items.push(this.add.text(x + (cw - 8) / 2, y + (ch - 8) / 2, '？？？', { fontFamily: FONT, fontSize: '17px', color: '#8f7b62', fontStyle: 'bold' }).setOrigin(0.5));
      }
    });
    items.push(this.add.text(400, 456, '←/→ 或 A/D 換頁    C / Esc 關閉    圖鑑存在這台電腦的瀏覽器裡，死亡重來也不會消失', { fontFamily: FONT, fontSize: '12px', color: '#5a3f2b', fontStyle: 'bold' }).setOrigin(0.5));
    this.panelUi = this.add.container(0, 0, items).setDepth(62);
    dressPaperPanels(this, this.panelUi);
  }

  /** Codex pages 3 and 4: weapons you have held, and a legend of statuses and traps. */
  private buildCodexExtra(items: Phaser.GameObjects.GameObject[]): void {
    const txt = (x: number, y: number, s: string, size: number, color: string, extra: Phaser.Types.GameObjects.Text.TextStyle = {}) =>
      items.push(this.add.text(x, y, s, { fontFamily: FONT, fontSize: `${size}px`, color, ...extra }));
    const cxG = this.add.graphics(); items.push(cxG);
    if (this.codexPage === 4) {
      const floorNames = ['', '第 1 層・古籍藏書室', '第 2 層・墨水工坊', '第 3 層・檔案庫', '第 4 層・燭光抄本廳', '第 5 層・館長的大圖書館'];
      const entries = Object.entries(this.sim.tuning.enemyTypes).filter(([, d]) => d.floor && d.moveId);
      for (let f = 1; f <= 5; f++) {
        const y0 = 46 + (f - 1) * 80;
        const row = entries.filter(([, d]) => d.floor === f);
        paperSheet(cxG, 22, y0, 756, 74, UI.slotLight, { r: 6, border: 2, shadow: 2, outline: 1.5 });
        txt(28, y0 + 3, floorNames[f] + '（' + row.length + ' 種專屬敵人）', 12, '#2c4a8a', { fontStyle: 'bold' });
        row.forEach(([, d], i) => {
          const x = 28 + i * 149;
          txt(x, y0 + 21, d.zhName ?? d.label, 12, '#2d1b10', { fontStyle: 'bold' });
          txt(x, y0 + 37, d.moveName ?? d.moveId ?? '', 11, '#8a5410', { fontStyle: 'bold' });
          items.push(this.add.text(x, y0 + 52, d.moveDesc ?? '', { fontFamily: FONT, fontSize: '9px', color: '#4a3424', wordWrap: { width: 142, useAdvancedWrap: true } }).setCrop(0, 0, 142 * RES, 22 * RES));
        });
      }
      items.push(this.add.text(400, 458, '←/→ 換頁    C / Esc 關閉    約 1/4 敵人帶紙盾（青色盾牌）：盾破前打不斷牠的招，受擊 3 次盾破', { fontFamily: FONT, fontSize: '12px', color: '#5a3f2b', fontStyle: 'bold' }).setOrigin(0.5));
      return;
    }
    if (this.codexPage === 2) {
      const kindName: Record<string, string> = { melee: '近戰', ranged: '遠程', lob: '拋擲', throw: '迴旋' };
      WEAPON_IDS.forEach((id, i) => {
        const col = i % 2, row = Math.floor(i / 2), x = 22 + col * 384, y = 50 + row * 100, known = this.sim.weaponsSeen.has(id);
        const wd = this.sim.tuning.weapons[id], info = WEAPON_INFO.find((w) => w.id === id)!;
        const c = cssToInt(wd.color);
        paperSheet(cxG, x, y, 372, 94, known ? UI.page : UI.slotLight, { r: 6, border: 2, shadow: 2, outline: 1.5 });
        if (known) cxG.lineStyle(2, c, 0.85).strokeRoundedRect(x + 1, y + 1, 370, 92, 5);
        if (!known) { items.push(this.add.text(x + 186, y + 46, '？？？', { fontFamily: FONT, fontSize: '18px', color: '#8f7b62', fontStyle: 'bold' }).setOrigin(0.5)); return; }
        txt(x + 8, y + 4, `${info.icon} ${wd.name}`, 15, paperTextColor(wd.color), { fontStyle: 'bold' });
        txt(x + 150, y + 6, `${kindName[wd.kind]}・右鍵：${wd.secondary.name}${id === this.sim.weaponId ? '（持有中）' : ''}`, 12, '#5a3f2b', { fontStyle: 'bold' });
        items.push(this.add.text(x + 8, y + 23, info.desc, { fontFamily: FONT, fontSize: '12px', color: '#3a2518', lineSpacing: 0, wordWrap: { width: 354, useAdvancedWrap: true } }).setCrop(0, 0, (354) * RES, 33 * RES));
        items.push(this.add.text(x + 8, y + 58, info.sec, { fontFamily: FONT, fontSize: '12px', color: '#1f5f86', fontStyle: 'bold', lineSpacing: 0, wordWrap: { width: 354, useAdvancedWrap: true } }).setCrop(0, 0, (354) * RES, 33 * RES));
      });
      txt(30, 458, '←/→ 換頁    C / Esc 關閉    武器：踩上起始房台座、或在寶物房撿到後就會記錄在這裡', 12, '#5a3f2b', { fontStyle: 'bold' });
      return;
    }
    const src: Record<string, string> = {
      burn: '來源：火墨噴口、餘燼抄寫員的火彈（第 3 層）、炸彈爆炸（第 4 層）。翻滾可撲滅',
      poison: '來源：蠹蟲接觸（第 3 層起）、毒墨池。每 1.6 秒 1 傷害；再中毒會疊層（最多 3），每層多撐 1.6 秒',
      slow: '來源：墨池、吐墨敵人的墨彈。移動速度 ×0.6',
      stun: '來源：守門者與館長的重壓。0.45 秒，之後 1.5 秒免疫',
      bleed: '來源：衝鋒書的撞擊（第 4 層起）。每走 300 像素受 1 傷害',
      weaken: '來源：書架砲台的金彈。造成的傷害 ×0.7',
      fatigue: '來源：館長的彈幕環。體力回復 ×0.4',
    };
    txt(22, 44, '異常狀態（頭上與左上角有圖示與倒數）', 14, '#2c4a8a', { fontStyle: 'bold' });
    STATUS_DEFS.forEach((s, i) => {
      const y = 70 + i * 54;
      cxG.fillStyle(UI.page, 1).fillRoundedRect(23, y + 1, 22, 22, 4);
      cxG.lineStyle(2, s.id === 'bleed' ? 0x8a5410 : paperUiInt(s.color), 1).strokeRoundedRect(23, y + 1, 22, 22, 4);
      items.push(this.add.text(34, y + 12, s.icon, { fontFamily: FONT, fontSize: '14px', color: paperTextColor(s.css), fontStyle: 'bold' }).setOrigin(0.5));
      txt(54, y, `${s.name}`, 14, paperTextColor(s.css), { fontStyle: 'bold' });
      items.push(this.add.text(104, y + 1, s.desc, { fontFamily: FONT, fontSize: '12px', color: '#3a2518', fontStyle: 'bold', wordWrap: { width: 270, useAdvancedWrap: true } }).setCrop(0, 0, (270) * RES, 18 * RES));
      items.push(this.add.text(54, y + 19, src[s.id], { fontFamily: FONT, fontSize: '11px', color: '#5a3f2b', wordWrap: { width: 330, useAdvancedWrap: true } }).setCrop(0, 0, (330) * RES, 30 * RES));
    });
    txt(408, 44, '陷阱（先看到紅色警告，再造成傷害）', 14, '#2c4a8a', { fontStyle: 'bold' });
    TRAP_INFO.forEach((tr, i) => {
      const y = 70 + i * 66;
      paperSheet(cxG, 374, y - 2, 372, 60, UI.page, { r: 6, border: 2, shadow: 2, outline: 1.5 });
      txt(382 + 22, y + 2, `${tr.name}`, 14, '#8a5410', { fontStyle: 'bold' });
      txt(520, y + 4, `第 ${tr.from} 層起`, 12, '#5a3f2b', { fontStyle: 'bold' });
      const themed = [1, 2, 3, 4, 5].map((f) => TRAP_SKINS[f]?.[tr.kind]?.name).filter(Boolean);   // M3 themed names per floor
      if (themed.length) txt(600, y + 4, `各層：${themed.join('、')}`, 10, '#5a3f2b');
      items.push(this.add.text(404, y + 22, tr.desc, { fontFamily: FONT, fontSize: '12px', color: '#3a2518', lineSpacing: 1, wordWrap: { width: 350, useAdvancedWrap: true } }).setCrop(0, 0, (350) * RES, 38 * RES));
    });
    txt(408, 342, '對付的方法', 14, '#2c4a8a', { fontStyle: 'bold' });
    items.push(this.add.text(408, 364, '・解毒書籤：清除燃燒／墨毒／流血\n・淨化墨水：清除全部，之後 3 秒免疫新狀態\n・防蠹書套（卡片）：狀態持續時間 −40%\n・翻滾的無敵時間可以穿過陷阱，也會撲滅火焰\n・陷阱也會傷敵人：把他們引過去', { fontFamily: FONT, fontSize: '12px', color: '#3a2518', lineSpacing: 4 }));
    txt(30, 458, '←/→ 換頁    C / Esc 關閉', 13, '#5a3f2b', { fontStyle: 'bold' });
  }

  /** HUD: owned cards as small icons along the bottom-left; hover for a tooltip. */
  private rebuildCardIcons(): void {
    this.cardIcons.forEach((o) => o.destroy());
    this.cardIcons = [];
    this.cardIconRects = [];
    if (!this.tooltip) return;
    let i = 0;
    for (const [id, n] of this.sim.owned) {
      const c = cardById(id);
      if (!c) continue;
      const x = 12 + i * 26, y = HUD_ROW1 - 11;
      const col = RARITY_COLOR[c.rarity];
      const cg = this.add.graphics().setDepth(19.8); paperSlot(cg, x + 11, y + 11, 22, 22); this.cardIcons.push(cg);
      this.cardIcons.push(this.add.rectangle(x + 11, y + 11, 22, 22, UI.slotIn, 0).setStrokeStyle(2, col).setDepth(20));
      this.cardIcons.push(this.add.text(x + 11, y + 11, c.icon, { fontFamily: FONT, fontSize: '13px', color: c.rarity === 'common' ? '#4a3424' : RARITY_CSS[c.rarity], fontStyle: 'bold' }).setOrigin(0.5).setDepth(21));
      if (n > 1) this.cardIcons.push(this.add.text(x + 21, y + 21, `${n}`, { fontFamily: 'monospace', fontSize: '10px', color: '#2d1b10', backgroundColor: '#fbf5e6dd' }).setOrigin(1, 1).setDepth(22));
      this.cardIconRects.push({ id, x, y, w: 22, h: 22 });
      i++;
    }
  }

  /** Per-frame UI that also runs while paused: hover highlight on choice cards, HUD tooltips. */
  private renderUi(): void {
    if (this.sim.quiet) return;
    const w = this.sim.cursorWorld;
    this.choiceCards.forEach((c) => {
      const hover = !!w && w.x >= c.x && w.x <= c.x + c.w && w.y >= c.y && w.y <= c.y + c.h;
      if (c.framed) c.bg.setStrokeStyle(hover ? 5 : 2, c.color, hover ? 0.9 : 0).setFillStyle(0x000000, 0);   // glow ring outside the paper border
      else c.bg.setStrokeStyle(hover ? 7 : 4, c.color).setFillStyle(hover ? 0x2a2040 : 0x1c1528, 1);
    });
    let tip = '';
    if (w && !this.sim.isPaused()) {
      const r = this.cardIconRects.find((q) => w.x >= q.x && w.x <= q.x + q.w && w.y >= q.y && w.y <= q.y + q.h);
      if (r) { const c = cardById(r.id)!; tip = `${c.name}（${RARITY_LABEL[c.rarity]}）×${this.sim.owned.get(r.id)}\n${c.desc}`; }
    }
    if (this.sim.bagOpen && this.bagInfo) {
      const hov = w ? this.bagRects.find((q) => w.x >= q.x && w.x <= q.x + q.w && w.y >= q.y && w.y <= q.y + q.h) : undefined;
      const id = hov ? (hov.kind === 'stack' ? hov.id : this.sim.hotbar[hov.i]) : this.sim.bagSel;
      this.bagInfo.setText(id ? this.itemInfoText(id) : '把滑鼠移到道具上看說明；點選道具後按 1–4（或點下方快捷欄）指派');
    }
    this.tooltip.setVisible(!!tip);
    if (tip && w) this.tooltip.setText(tip).setPosition(Math.min(w.x + 12, 800 - this.tooltip.width - 4), Math.max(4, w.y - this.tooltip.height - 8));
  }

  private floatText(x: number, y: number, s: string, color: string): void {
    if (this.sim.quiet) return;
    const sp = proj(x, y);
    const t = this.add.text(sp.x, sp.y, s, { fontFamily: FONT, fontSize: '15px', color: paperTextColor(color), fontStyle: 'bold', stroke: '#f8f3e6', strokeThickness: 4 }).setOrigin(0.5).setDepth(40);
    this.tweens.add({ targets: t, y: sp.y - 18, alpha: 0, duration: 600, onComplete: () => t.destroy() });
  }

  private fxBurst(x: number, y: number, r: number, color: number): void {
    if (this.sim.quiet) return;
    const sp = proj(x, y), sc = scaleAt(y);
    const c = this.add.circle(sp.x, sp.y, r, color, 0.35).setStrokeStyle(2, color, 0.9).setDepth(9);
    // 巨型書 重壓 burst (radius = slam radius, gold): soft paper dust instead of a big opaque gold disc
    const tomeBurst = color === 0xd9a441 && r >= 50;
    // 2026-12-26 player item / shield / chain bursts: soft folded paper scraps instead of a flat coloured disc (HP ink = warm amber, never red)
    const paperBurst: Record<number, number[]> = { 0xe0504a: [PC.gold, PC.goldLt, PC.parchment], 0x7fd36b: [0x8fbf6a, PC.parchment, PC.tealLt], 0x9be86a: [0x9cbf7a, PC.parchment2, PC.paper], 0xbfe8ff: [PC.tealLt, PC.paper, PC.parchment], 0x7fe8ff: [PC.tealLt, PC.parchment, PC.paper], 0x6b4ad8: [PC.indigoLt, PC.parchment2, PC.paper] };
    const pb = paperBurst[color];
    if (pb) {
      c.destroy();
      const n = 7;
      for (let i = 0; i < n; i++) {
        const an = (i / n) * Math.PI * 2 + 0.3, d = r * 0.75 * sc;
        const pc = pb[i % pb.length];
        // depth 16: above the characters and the front expansion layer, so the scraps stay readable around the cat
        const q = this.add.rectangle(sp.x + Math.cos(an) * 4, sp.y + Math.sin(an) * 3, 9, 6.5, PC.paper, 0.95).setStrokeStyle(1, pc, 1).setDepth(16).setAngle((an * 180) / Math.PI);
        const inner = this.add.rectangle(q.x, q.y, 6, 4, pc, 0.9).setDepth(16.1).setAngle(q.angle);
        const fold = this.add.rectangle(q.x, q.y, 6, 0.8, PC.pageShade, 0.8).setDepth(16.2).setAngle(q.angle + 35);
        this.tweens.add({ targets: [q, inner, fold], x: sp.x + Math.cos(an) * d * 1.25, y: sp.y + Math.sin(an) * d * 1.25 * KY + 5, angle: `+=${i % 2 ? 120 : -120}`, alpha: 0, duration: 620, ease: 'Sine.easeOut', onComplete: () => { q.destroy(); inner.destroy(); fold.destroy(); } });
      }
      return;
    }
    if (tomeBurst) c.setFillStyle(0xdcc9a2, 0.14).setStrokeStyle(2, 0xe6d6b4, 0.35);
    c.setScale(0.4 * sc, 0.4 * KY);
    this.tweens.add({ targets: c, scaleX: sc, scaleY: KY, alpha: 0, duration: tomeBurst ? 320 : 240, onComplete: () => c.destroy() });
  }

  /**
   * Hit feedback (2026-12-25, 攻擊特效方案一): 3-4 small rotating paper scraps in warm parchment / tan / muted gold that drift
   * outward and fade gently, instead of the old bright yellow-white hex star that grew 2.2x.
   */
  private paperScrapFx = { bursts: 0, scraps: 0, stars: 0, colors: [] as number[], tiers: [0, 0, 0], creases: 0 };
  private spawnHitSpark(x: number, y: number, tier: 1 | 2 | 3 = 1): void {
    const sp = proj(x, y);
    const cols = tier === 1 ? [0xf4ecd0, 0xdcc9a2, 0xd8b878, 0xe6d6b4] : [0xf4ecd0, 0xdcc9a2, 0xd8b878, 0xe6d6b4, 0xc9a24a, 0xd9b25e];
    const n = tier === 1 ? 3 + (Math.floor(this.time.now / 7) % 2) : tier === 2 ? 5 + (this.paperScrapFx.bursts % 2) : 7 + (this.paperScrapFx.bursts % 3);
    this.paperScrapFx.bursts++;
    this.paperScrapFx.tiers[tier - 1]++;
    if (tier >= 2) this.impactCrease(sp.x, sp.y, tier as 2 | 3);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (i % 2) * 0.7 + (this.paperScrapFx.bursts % 3) * 0.4;
      const col = cols[(i + this.paperScrapFx.bursts) % cols.length];
      let w = 7 + (i % 2) * 3, h = 5 + ((i + 1) % 2) * 2;
      if (tier === 2) { w += 2; h += 1.5; } else if (tier === 3) { w += 3; h += 2; }
      const big = tier === 3 && i < 2;                       // tier 3: 1-2 larger folded page-corner cut-outs
      if (big) { w = 13; h = 10; }
      const inkFleck = tier >= 2 && i % 3 === 2;             // tier 2/3: a subtle ink-fleck paper cut-out among parchment + antique gold
      const fill = inkFleck ? 0x3a4a6a : col;
      const ang0 = (a * 180) / Math.PI;
      let sc: Phaser.GameObjects.Shape;
      if (big) {
        // folded page corner: a triangle with a small folded flap, off-white paper edge
        sc = this.add.triangle(sp.x, sp.y, 0, h, w, h, w * 0.15, 0, fill, 0.88).setStrokeStyle(1.2, 0xf4efe2, 0.95).setDepth(15.2).setAngle(ang0);
      } else if (tier >= 2) {
        sc = this.add.rectangle(sp.x, sp.y, w, h, fill, inkFleck ? 0.8 : 0.88).setStrokeStyle(1, 0xf4efe2, 0.9).setDepth(15.1).setAngle(ang0);
      } else {
        sc = this.add.rectangle(sp.x, sp.y, w, h, fill, 0.85).setDepth(9).setAngle(ang0);
      }
      this.paperScrapFx.scraps++;
      if (!this.paperScrapFx.colors.includes(fill)) this.paperScrapFx.colors.push(fill);
      const d = (tier === 1 ? 15 : tier === 2 ? 19 : 24) + (i % 3) * 5;
      const spin = tier === 3 ? 260 : tier === 2 ? 190 : 140;
      this.tweens.add({ targets: sc, x: sp.x + Math.cos(a) * d, y: sp.y + Math.sin(a) * d * 0.8 + 3, angle: ang0 + (i % 2 ? spin : -spin), alpha: 0, duration: tier === 1 ? 380 : tier === 2 ? 420 : 480, ease: 'Sine.easeOut', onComplete: () => sc.destroy() });
    }
  }

  /** Tier 2: faint parchment impact crease ring. Tier 3: soft warm-parchment paper-puff ring. Low alpha, never flashing, never red. */
  private impactCrease(sx: number, sy: number, tier: 2 | 3): void {
    const r0 = tier === 2 ? 6 : 8, r1 = tier === 2 ? 17 : 26;
    const ring = this.add.ellipse(sx, sy, r0 * 2, r0 * 2 * 0.8).setStrokeStyle(tier === 2 ? 1.5 : 3, tier === 2 ? 0xe6d6b4 : 0xf1e3c4, tier === 2 ? 0.42 : 0.36).setDepth(15);
    if (tier === 3) ring.setFillStyle(0xf1e3c4, 0.12);
    this.tweens.add({ targets: ring, scaleX: r1 / r0, scaleY: r1 / r0, alpha: 0, duration: tier === 2 ? 240 : 320, ease: 'Sine.easeOut', onComplete: () => ring.destroy() });
    this.paperScrapFx.creases++;
  }

  /**
   * Tiered hit feedback (2026-12-26, 攻擊特效方案三). Presentation only: reads the sim state / event order, never writes it.
   *  tier 1 light / normal hit          : 3-4 parchment scraps + the existing gentle squash
   *  tier 2 combo finisher / secondary / skill card : 5-6 layered scraps + crease ring + crisper squash-tilt + 1.8 px / 55 ms nudge
   *  tier 3 heavy slam / boss hit / kill / shield break : 7-9 scraps incl. page corners + paper-puff ring + 2.8 px / 75 ms shake
   */
  private hitMemo = {
    pending: null as null | { id: number; x: number; y: number; amount: number; style: string; killed: boolean; boss: boolean; armorBroke: boolean },
    armorBroke: false,
    secUses: 0, secKind: '', secAt: -1e9,
    nudges: 0,
  };
  private trackSecondary(): void {
    const u = this.sim.secUses;
    if (u > this.hitMemo.secUses) { this.hitMemo.secAt = this.time.now; this.hitMemo.secKind = this.sim.secKind(); }
    this.hitMemo.secUses = u;
  }
  private secondaryRecent(): boolean {
    const k = this.hitMemo.secKind, age = this.time.now - this.hitMemo.secAt;
    if (this.sim.sec.state === 'thrust' || this.sim.whirl) return true;
    const win = k === 'spin' || k === 'whirl' ? 2600 : k === 'lob' ? 1100 : k === 'scatter' || k === 'fan' ? 900 : 450;
    return age >= 0 && age <= win;
  }
  private classifyHit(m: { id: number; x: number; y: number; amount: number; style: string; killed: boolean; boss: boolean; armorBroke: boolean }, card: boolean): 1 | 2 | 3 {
    if (m.killed || m.boss || m.armorBroke) return 3;
    if (this.sim.weaponId === 'tome' && this.time.now - this.hitMemo.secAt < 120 && this.hitMemo.secKind === 'slam') return 3;
    if (card) return 2;
    if (this.secondaryRecent()) return 2;
    if (this.sim.weaponId === 'quill' && this.sim.comboStep === 2) return 2;
    if (m.style === 'big' && m.amount >= 3) return 2;
    return 1;
  }
  private tierCamera(tier: 1 | 2 | 3): void {
    if (tier === 1) return;
    // px -> shake intensity (fraction of the camera width); stays well under the existing gameplay shakes
    const px = tier === 2 ? 1.8 : 2.8, ms = tier === 2 ? 55 : 75;
    this.cameras.main.shake(ms, px / Math.max(1, this.cameras.main.width));
    this.hitMemo.nudges++;
  }
  private tierTargetPulse(id: number, tier: 1 | 2 | 3): void {
    if (tier === 1) return;
    const v = this.views.get(id) as EnemyView2D | undefined;
    v?.hitPulse?.(tier);
  }
  private playTier(x: number, y: number, id: number, tier: 1 | 2 | 3): void {
    this.spawnHitSpark(x, y, tier);
    this.tierCamera(tier);
    this.tierTargetPulse(id, tier);
  }
  /** hits that never emit a spark (skill-card blast / push) are resolved once the simulation step has finished */
  private flushPendingHit(): void {
    const m = this.hitMemo.pending; this.hitMemo.pending = null;
    if (!m || this.sim.quiet || this.renderMode === 'null') return;
    if (m.amount >= 999) return;          // scripted removals (killAllEnemies) are not player hits
    this.playTier(m.x, m.y, m.id, this.classifyHit(m, true));
  }

  /** Player weapon attack colours drawn this frame / since reset (test readout: no pure white, whip not red/pink). */
  private weaponFx = { white: 0, colors: {} as Record<string, number[]>, peakSlashFill: 0, enemyHitTints: [] as number[] };
  private noteWeaponColor(kind: string, col: number): void {
    const arr = (this.weaponFx.colors[kind] ??= []);
    if (!arr.includes(col)) arr.push(col);
    const r = (col >> 16) & 255, g = (col >> 8) & 255, b = col & 255;
    if (r >= 0xf0 && g >= 0xf0 && b >= 0xf0) this.weaponFx.white++;
  }

  /**
   * Aim indicator (always while alive): small arc + arrow around the player pointing at the cursor, tinted per weapon
   * (墨水筆 adds a dotted aim line). Swing: crescent sweeping through the attack arc; each weapon looks different.
   */
  private drawAimAndSlash(): void {
    const g = this.aimGfx.clear();
    const sg = this.slashGfx.clear();
    if (this.sim.dead || this.sim.won) return;
    const a = Math.atan2(this.sim.aim.y, this.sim.aim.x);
    const r = this.sim.tuning.player.size / 2 + 12 + (this.heroActive ? 8 : 0);   // art only: keep the aim arrow clear of the hero's quill
    const ready = this.sim.attackCd <= 0;
    const wcol = this.weaponColor();
    const col = ready ? wcol : 0x5a7a72;
    const span = Phaser.Math.DegToRad(this.sim.weaponId === 'tome' ? 52 : 34);
    g.lineStyle(this.sim.weaponId === 'tome' ? 4 : 3, col, ready ? 0.95 : 0.6);
    g.beginPath();
    g.arc(this.sim.px, this.sim.py, r, a - span, a + span, false);
    g.strokePath();
    const tip = r + 10;
    g.fillStyle(col, ready ? 0.95 : 0.6);
    g.fillTriangle(
      this.sim.px + Math.cos(a) * tip, this.sim.py + Math.sin(a) * tip,
      this.sim.px + Math.cos(a - 0.24) * (r + 1), this.sim.py + Math.sin(a - 0.24) * (r + 1),
      this.sim.px + Math.cos(a + 0.24) * (r + 1), this.sim.py + Math.sin(a + 0.24) * (r + 1),
    );
    if (this.sim.weaponId === 'pen') {
      for (let d = tip + 8; d < tip + 70; d += 10) g.fillStyle(col, 0.5).fillCircle(this.sim.px + Math.cos(a) * d, this.sim.py + Math.sin(a) * d, 1.5);
    } else if (this.sim.weaponId === 'boomerang') {
      const reach = this.sim.tuning.weapons.boomerang.rangePx * this.sim.stats.rangeMult;
      for (let d = tip + 8; d < reach; d += 14) g.fillStyle(col, 0.4).fillCircle(this.sim.px + Math.cos(a) * d, this.sim.py + Math.sin(a) * d, 1.6);
    } else if (this.sim.weaponId === 'staff') {
      // landing reticle: where the ink ball will come down (solid = impact, dotted = the puddle it leaves)
      const w = this.sim.tuning.weapons.staff, tg = this.sim.lobTarget(w.rangePx);
      g.lineStyle(2, col, 0.75).strokeCircle(tg.x, tg.y, w.impactRadiusPx ?? 34);
      for (let k = 0; k < 18; k++) { const aa = (k / 18) * Math.PI * 2; g.fillStyle(col, 0.45).fillCircle(tg.x + Math.cos(aa) * (w.puddle?.radiusPx ?? 42), tg.y + Math.sin(aa) * (w.puddle?.radiusPx ?? 42), 1.5); }
      for (let d = tip + 8; d < Math.hypot(tg.x - this.sim.px, tg.y - this.sim.py) - 6; d += 12) g.fillStyle(col, 0.35).fillCircle(this.sim.px + Math.cos(a) * d, this.sim.py + Math.sin(a) * d, 1.4);
    }
    // quill combo pips under the player
    if (this.sim.weaponId === 'quill' && this.sim.comboStep >= 0 && this.sim.sinceSwing < this.sim.curSwing.cooldownMs + (this.sim.tuning.weapons.quill.combo?.windowMs ?? 0)) {
      for (let i = 0; i < 3; i++) g.fillStyle(i <= this.sim.comboStep ? 0xbfe8ff : 0x3a4a58, 1).fillRect(this.sim.px - 10 + i * 8, this.sim.py + 15, 5, 3);
    }

    if (this.sim.attackSwing <= 0) return;
    const prog = 1 - this.sim.attackSwing / this.sim.attackSwingTotal; // 0 -> 1
    const sa = Math.atan2(this.sim.attackDir.y, this.sim.attackDir.x);
    const alpha = prog < 0.7 ? 1 : 1 - (prog - 0.7) / 0.3;
    if (this.sim.weaponId === 'tome') { this.drawTomeSweep(sg, prog, sa); return; }
    if (this.sim.weaponId === 'pen' || this.sim.weaponId === 'staff' || this.sim.weaponId === 'boomerang') {
      // muzzle splash at the nib / staff head / throwing hand
      const mx = this.sim.px + Math.cos(sa) * 16, my = this.sim.py + Math.sin(sa) * 16;
      // 方案一: soft ink splash + warm parchment ring (was a bright white ring for staff / boomerang), fading in and out
      const menv = Math.min(1, prog / 0.2) * (prog < 0.55 ? 1 : Math.max(0, 1 - (prog - 0.55) / 0.45));
      const c1 = this.sim.weaponId === 'pen' ? 0x8f86c8 : wcol, c2 = 0xf4ecd0;
      this.noteWeaponColor(this.sim.weaponId, c1); this.noteWeaponColor(this.sim.weaponId, c2);
      if (this.sim.weaponId === 'pen') {
        sg.fillStyle(PC.indigoLt, 0.35 * menv).fillCircle(mx, my, 3 + 4 * prog);
        for (let i = 0; i < 4; i++) {
          const aa = sa + (i - 1.5) * 0.42, d = 6 + 12 * prog;
          const cx = mx + Math.cos(aa) * d, cy = my + Math.sin(aa) * d;
          paperShape(sg, [{ x: cx + Math.cos(aa) * 3.2, y: cy + Math.sin(aa) * 3.2 }, { x: cx - Math.sin(aa) * 1.8, y: cy + Math.cos(aa) * 1.8 }, { x: cx - Math.cos(aa) * 2.4, y: cy - Math.sin(aa) * 2.4 }, { x: cx + Math.sin(aa) * 1.8, y: cy - Math.cos(aa) * 1.8 }], PC.indigo, { alpha: 0.8 * menv, border: 1, shadow: false });
        }
      } else if (this.sim.weaponId === 'staff') {
        for (let i = 0; i < 3; i++) {
          const aa = sa + (i - 1) * 0.7 - 0.3 * prog, d = 8 + 9 * prog;
          const cx = mx + Math.cos(aa) * d, cy = my + Math.sin(aa) * d - 3 * prog;
          paperShape(sg, [{ x: cx - 3, y: cy - 2 }, { x: cx + 3.5, y: cy - 3 }, { x: cx + 3, y: cy + 2.5 }, { x: cx - 3.5, y: cy + 2 }], i === 1 ? PC.tealLt : PC.parchment2, { alpha: 0.8 * menv, border: 1, shadow: false });
        }
      } else {
        sg.lineStyle(3, PC.paper, 0.5 * menv).beginPath().arc(mx, my, 7 + 8 * prog, sa - 1.2, sa + 1.2, false).strokePath();
        sg.lineStyle(1.4, PC.tealLt, 0.6 * menv).beginPath().arc(mx, my, 7 + 8 * prog, sa - 1.2, sa + 1.2, false).strokePath();
        for (let i = 0; i < 2; i++) {
          const aa = sa + (i ? 0.9 : -0.9), d = 9 + 8 * prog;
          const cx = mx + Math.cos(aa) * d, cy = my + Math.sin(aa) * d;
          paperShape(sg, [{ x: cx - 3, y: cy - 2.2 }, { x: cx + 3, y: cy - 2.2 }, { x: cx + 2.4, y: cy + 2.2 }, { x: cx - 2.6, y: cy + 2 }], PC.parchment, { alpha: 0.8 * menv, border: 1, shadow: false });
        }
      }
      return;
    }
    if (this.sim.weaponId === 'whip') {
      // the lash cracks outward in a wave; the bright last stretch is the sweet spot (+50% damage)
      const w = this.sim.tuning.weapons.whip, len = w.rangePx * this.sim.stats.rangeMult, ext = Math.min(1, prog * 2.4), n = 16;
      const ux = Math.cos(sa), uy = Math.sin(sa);
      const pt = (i: number) => { const t = (i / n) * ext, wob = Math.sin(t * 9 - prog * 14) * 9 * t * (1 - 0.5 * ext); return { x: this.sim.px + ux * len * t - uy * wob, y: this.sim.py + uy * len * t + ux * wob, t }; };
      // 方案一: warm book-cord twine / ochre body and a pale-gold tip (sweet spot), never red / pink like enemy telegraphs
      const wenv = Math.min(1, prog / 0.15) * (prog < 0.6 ? 1 : Math.max(0, 1 - (prog - 0.6) / 0.4));
      for (let pass = 0; pass < 2; pass++) {
        const wc = pass ? 0xe8d08c : 0xb8864b;
        this.noteWeaponColor('whip', wc);
        sg.lineStyle(pass ? 5 : 3, wc, (pass ? 0.85 : 0.9) * wenv);
        sg.beginPath();
        let started = false;
        for (let i = 0; i <= n; i++) { const p = pt(i); if (pass && p.t < (w.tipFrac ?? 0.7)) continue; if (!started) { sg.moveTo(p.x, p.y); started = true; } else sg.lineTo(p.x, p.y); }
        sg.strokePath();
      }
      const tp = pt(n);
      this.noteWeaponColor('whip', 0xf4ecd0);
      {
        const rib: Array<{ x: number; y: number; t: number }> = [];
        for (let i = 0; i <= n; i++) rib.push(pt(i));
        sg.lineStyle(8, PC.paper, 0.55 * wenv).beginPath();
        rib.forEach((q, i) => (i ? sg.lineTo(q.x, q.y) : sg.moveTo(q.x, q.y)));
        sg.strokePath();
        for (let pass = 0; pass < 2; pass++) {
          const wc = pass ? 0xe8d08c : 0xb8864b;
          sg.lineStyle(pass ? 5 : 3, wc, (pass ? 0.85 : 0.9) * wenv);
          sg.beginPath();
          let started = false;
          for (let i = 0; i <= n; i++) { const q = rib[i]; if (pass && q.t < (w.tipFrac ?? 0.7)) continue; if (!started) { sg.moveTo(q.x, q.y); started = true; } else sg.lineTo(q.x, q.y); }
          sg.strokePath();
        }
        for (let i = 2; i < n - 1; i += 2) {
          const q = rib[i], q2 = rib[i + 1];
          sg.lineStyle(0.8, PC.walnutDk, 0.45 * wenv).lineBetween(q.x - 2, q.y - 1.6, q2.x + 2, q2.y + 1.6);
        }
        const pv = pt(n - 1), dx = tp.x - pv.x, dy = tp.y - pv.y, dl = Math.hypot(dx, dy) || 1, ux = dx / dl, uy = dy / dl;
        paperShape(sg, [{ x: tp.x + ux * 7, y: tp.y + uy * 7 }, { x: tp.x - uy * 3.2, y: tp.y + ux * 3.2 }, { x: tp.x - ux * 3, y: tp.y - uy * 3 }, { x: tp.x + uy * 3.2, y: tp.y - ux * 3.2 }], 0xf4ecd0, { alpha: 0.9 * wenv, border: 1.2, shadow: false });
      }
      return;
    }
    const sw = this.sim.curSwing;
    const half = Phaser.Math.DegToRad(sw.arcDeg / 2);
    const lead = sa - half + 2 * half * Math.min(1, prog * 1.3);
    const trail = 70;   // (tome has its own soft sweep, see drawTomeSweep)
    const tail = Math.max(sa - half, lead - Phaser.Math.DegToRad(trail));
    const outer = sw.rangePx * this.sim.stats.rangeMult;
    const finisher = this.sim.weaponId === 'quill' && this.sim.comboStep === 2;
    // 方案一: soft warm paper slash (peak fill 0.40, warm parchment edge, smooth fade in / out) instead of 0.75 alpha + white stroke
    let inner = this.sim.tuning.player.size / 2 + 4, fill = 0xf1e3c4, edge = 0xf4ecd0, lw = 3;
    if (this.sim.weaponId === 'scissors') { inner = outer - 12; fill = 0xe9dcc0; edge = 0xf4ecd0; lw = 2; }
    if (this.sim.weaponId === 'quill') { inner = outer - (finisher ? 22 : 12); fill = finisher ? 0xe8d08c : 0xf1e3c4; edge = finisher ? 0xf0dc9c : 0xf4ecd0; lw = finisher ? 3 : 2; }
    const senv = Math.min(1, prog / 0.2) * (prog < 0.6 ? 1 : Math.max(0, 1 - (prog - 0.6) / 0.4));
    const se = senv * senv * (3 - 2 * senv);
    const wk = this.sim.weaponId === 'practice' ? 'quill' : this.sim.weaponId;
    this.noteWeaponColor(wk, fill); this.noteWeaponColor(wk, edge);
    this.weaponFx.peakSlashFill = Math.max(this.weaponFx.peakSlashFill, 0.40 * se);
    sg.fillStyle(fill, (this.sim.weaponId === 'scissors' ? 0.40 : 0.62) * se);   // quill: layered parchment page crescent, a touch more present (recorded peak unchanged)
    sg.beginPath();
    sg.arc(this.sim.px, this.sim.py, outer, tail, lead, false);
    sg.arc(this.sim.px, this.sim.py, inner, lead, tail, true);
    sg.closePath();
    sg.fillPath();
    sg.lineStyle(lw + 2.5, PC.paper, 0.8 * se);
    sg.beginPath();
    sg.arc(this.sim.px, this.sim.py, outer + 1.5, tail, lead, false);
    sg.strokePath();
    sg.lineStyle(lw, edge, 0.7 * se);
    sg.beginPath();
    sg.arc(this.sim.px, this.sim.py, outer, tail, lead, false);
    sg.strokePath();
    sg.lineStyle(0.9, PC.pageShade, 0.45 * se);
    sg.beginPath();
    sg.arc(this.sim.px, this.sim.py, (inner + outer) / 2, tail + 0.05, lead - 0.02, false);
    sg.strokePath();
    {
      const px = this.sim.px, py = this.sim.py;
      if (this.sim.weaponId === 'scissors') {
        for (const off of [-0.16, 0.16]) {
          const aa = lead + off, rr = outer - 4;
          const bx = px + Math.cos(aa) * rr, by = py + Math.sin(aa) * rr;
          const tx = -Math.sin(aa), ty = Math.cos(aa);
          paperShape(sg, [{ x: bx + Math.cos(aa) * 11, y: by + Math.sin(aa) * 11 }, { x: bx + tx * 2.6 - Math.cos(aa) * 7, y: by + ty * 2.6 - Math.sin(aa) * 7 }, { x: bx - tx * 2.6 - Math.cos(aa) * 7, y: by - ty * 2.6 - Math.sin(aa) * 7 }], off < 0 ? PC.parchment : PC.paper2, { alpha: 0.9 * se, border: 1.3, shadow: false });
        }
      } else {
        const bx = px + Math.cos(lead) * (outer - 6), by = py + Math.sin(lead) * (outer - 6);
        const tx = -Math.sin(lead), ty = Math.cos(lead);
        paperShape(sg, [{ x: bx + Math.cos(lead) * (finisher ? 16 : 12), y: by + Math.sin(lead) * (finisher ? 16 : 12) }, { x: bx + tx * 4 - Math.cos(lead) * 8, y: by + ty * 4 - Math.sin(lead) * 8 }, { x: bx - Math.cos(lead) * 10, y: by - Math.sin(lead) * 10 }, { x: bx - tx * 4 - Math.cos(lead) * 8, y: by - ty * 4 - Math.sin(lead) * 8 }], finisher ? PC.goldLt : PC.parchment, { alpha: 0.92 * se, border: 1.4, shadow: false });
        sg.lineStyle(0.9, PC.indigoLt, 0.7 * se).lineBetween(bx - Math.cos(lead) * 7, by - Math.sin(lead) * 7, bx + Math.cos(lead) * 9, by + Math.sin(lead) * 9);
        for (let i = 0; i < 3; i++) {
          const aa = tail + (lead - tail) * (0.2 + i * 0.25), d = outer + 5 + i * 2;
          sg.fillStyle(PC.indigo, 0.55 * se).fillCircle(px + Math.cos(aa) * d, py + Math.sin(aa) * d, 1.6 - i * 0.3);
        }
      }
    }
    if (finisher) {
      // soft warm-gold ink arc outside the finisher (was a pure-white outer arc)
      this.noteWeaponColor(wk, 0xd8b878);
      sg.lineStyle(2, 0xd8b878, 0.55 * se);
      sg.beginPath();
      sg.arc(this.sim.px, this.sim.py, outer + 6, tail, lead, false);
      sg.strokePath();
    }
  }

  /**
   * 巨型書 (2026-12-24, user: 閃爍感太強不舒服): a soft papercraft page sweep instead of the old opaque gold arc (0.6 alpha)
   * with a 6 px dark edge. Warm parchment / sepia bands, peak fill alpha <= 0.26, smooth fade in and out over the swing,
   * a few trailing paper pages, the book drawn in muted tones, and a soft dust ring where the swing lands.
   */
  private tomeFx = { frames: 0, peakFill: 0, whiteFills: 0 };
  private drawTomeSweep(sg: Phaser.GameObjects.Graphics, prog: number, sa: number): void {
    this.tomeFx.frames++;
    const sw = this.sim.curSwing, px = this.sim.px, py = this.sim.py;
    const half = Phaser.Math.DegToRad(sw.arcDeg / 2);
    const ease = (t: number) => 1 - (1 - t) * (1 - t);
    const lead = sa - half + 2 * half * ease(Math.min(1, prog * 1.15));
    const tail = Math.max(sa - half, lead - Phaser.Math.DegToRad(110));
    const outer = sw.rangePx * this.sim.stats.rangeMult, inner = this.sim.tuning.player.size / 2 + 6;
    // envelope: fade in over the first 25%, hold, fade out over the last 40%
    const env = Math.min(1, prog / 0.25) * (prog < 0.6 ? 1 : Math.max(0, 1 - (prog - 0.6) / 0.4));
    const e = env * env * (3 - 2 * env);
    const band = (r0: number, r1: number, a0: number, a1: number, col: number, al: number) => {
      if (a1 - a0 < 0.01 || al <= 0.003) return;
      this.tomeFx.peakFill = Math.max(this.tomeFx.peakFill, al);
      if (col === 0xffffff) this.tomeFx.whiteFills++;
      sg.fillStyle(col, al).beginPath().arc(px, py, r1, a0, a1, false).arc(px, py, r0, a1, a0, true).closePath().fillPath();
    };
    // trailing pages (older positions of the sweep), faintest first
    for (let i = 3; i >= 1; i--) {
      const back = Phaser.Math.DegToRad(16 * i);
      const l1 = lead - back, t1 = Math.max(sa - half, tail - back);
      if (l1 <= sa - half + 0.02) continue;
      band(outer - 16, outer - 4, t1, Math.min(l1, lead), 0xe9dcc0, 0.10 * e / i);
    }
    // main sweep: soft sepia body + warm parchment rim (no white, no dark hard edge)
    band(inner, outer, tail, lead, 0xc9a36a, 0.20 * e);
    band(outer - 9, outer, tail, lead, 0xf1e3c4, 0.26 * e);
    // the book at the leading edge, muted leather and soft gold
    const bx = px + Math.cos(lead) * (outer - 12), by = py + Math.sin(lead) * (outer - 12);
    paperShape(sg, [{ x: bx - 9, y: by - 11 }, { x: bx + 8, y: by - 11 }, { x: bx + 8, y: by + 11 }, { x: bx - 9, y: by + 11 }], PC.leather, { alpha: 0.9 * e, border: 1.6, shadow: false });
    sg.fillStyle(PC.parchment2, 0.85 * e).fillRect(bx + 8, by - 9.5, 3, 20);
    sg.fillStyle(PC.leatherDk, 0.9 * e).fillRect(bx - 9, by - 11, 3, 22);
    sg.lineStyle(1, PC.gold, 0.7 * e).strokeRect(bx - 4.5, by - 8, 10, 16);
    for (let i = 1; i <= 3; i++) {
      const pa = lead - Phaser.Math.DegToRad(14 * i + 6), pr = outer - 10 - i * 3;
      const cx = px + Math.cos(pa) * pr, cy = py + Math.sin(pa) * pr;
      const tx = -Math.sin(pa), ty = Math.cos(pa), fl = 1 + 0.15 * Math.sin(prog * 9 + i);
      paperShape(sg, [{ x: cx + Math.cos(pa) * 7, y: cy + Math.sin(pa) * 7 }, { x: cx + tx * 5 * fl - Math.cos(pa) * 5, y: cy + ty * 5 * fl - Math.sin(pa) * 5 }, { x: cx - Math.cos(pa) * 7, y: cy - Math.sin(pa) * 7 }, { x: cx - tx * 5 * fl - Math.cos(pa) * 5, y: cy - ty * 5 * fl - Math.sin(pa) * 5 }], i % 2 ? PC.parchment : PC.paper, { alpha: (0.7 - i * 0.15) * e, border: 1.1, shadow: false });
    }
    // soft landing dust ring near the end of the swing
    if (prog > 0.55) {
      const k = (prog - 0.55) / 0.45, lx = px + Math.cos(sa + half) * (outer - 6), ly = py + Math.sin(sa + half) * (outer - 6);
      sg.lineStyle(2, 0xe6d6b4, 0.28 * (1 - k)).strokeEllipse(lx, ly, 14 + 26 * k, 8 + 14 * k);
    }
  }

  private weaponColor(): number {
    const id = this.sim.weaponId;
    if (id === 'tome') return 0xf0c060;
    if (id === 'pen') return 0xb89cff;
    if (id === 'quill' || id === 'practice') return 0x7fffd4;
    if (id === 'whip') return 0xc4955a;   // 方案一: warm ochre aim arc, not the old pink
    return cssToInt(this.sim.tuning.weapons[id].color);
  }

  /** A little spinning folded book (boomerang / page whirl), papercraft with paper edge + soft shadow. */
  private drawBook(g: Phaser.GameObjects.Graphics, x: number, y: number, ang: number): void {
    drawFlyingBook(g, x, y, ang);
  }

  /** Weapon props for pedestals / ground drops / wheel icons: unified layered papercraft (src/view/papercraftProps.ts). */
  private drawWeaponGlyph(g: Phaser.GameObjects.Graphics, id: WeaponId, x: number, y: number): void {
    drawWeaponProp(g, id, x, y);
  }

  /** Per-frame world FX: ink traps, enemy statuses, player-bolt trails, shield ring, pickups. */
  private drawFx(): void {
    const g = this.fxGfx.clear();
    const ignite = this.sim.stats.synergies.includes('ignite_trap');
    for (const tr of this.sim.traps) {
      const k = Math.max(0, tr.left / tr.total);
      g.fillStyle(0x1a0f2e, 0.55 + 0.25 * k).fillEllipse(tr.x, tr.y, tr.r * 2, tr.r * 1.5);
      g.lineStyle(2, ignite ? 0xff8a00 : 0x6b4ad8, 0.5 + 0.5 * k).strokeEllipse(tr.x, tr.y, tr.r * 2, tr.r * 1.5);
    }
    const now = this.time.now;
    // scroll-staff puddles (under everything), landing markers and the ink ball in flight
    for (const p of this.sim.puddles) {
      const k = Math.max(0, p.left / p.total), poison = p.def.status === 'poison';
      drawInkPool(g, p.x, p.y, p.r, k, poison, now);   // 2026-12-26: layered paper-cut ink wash
    }
    for (const l of this.sim.lobs) {
      const k = Math.min(1, l.t / l.total), col = l.big ? 0x7ad33a : 0x58c4a8;
      drawLandingMark(g, l.x1, l.y1, l.rad, k, l.big ? 0x6f9a55 : PC.tealLt);
      const bx = l.x0 + (l.x1 - l.x0) * k, by = l.y0 + (l.y1 - l.y0) * k, hgt = Math.sin(k * Math.PI) * 54;
      g.fillStyle(PC.shadow, 0.26).fillEllipse(bx + 3, by + 2, 14, 5);
      drawInkBall(g, bx, by - hgt, l.big, k * 5);
    }
    for (const b of this.sim.booms) { g.lineStyle(1.5, PC.goldLt, 0.28).strokeCircle(b.x, b.y, 12); this.drawBook(g, b.x, b.y, b.spin); }
    for (const bk of this.sim.whirlBooks()) this.drawBook(g, bk.x, bk.y, this.time.now / 60);
    if (this.sim.whirl) {
      const orb = this.sim.whirl.orbit;
      for (let i = 0; i < 16; i++) { const an = (i / 16) * Math.PI * 2 + now / 900; g.fillStyle(PC.parchment2, 0.35).fillEllipse(this.sim.px + Math.cos(an) * orb, this.sim.py + Math.sin(an) * orb, 4, 2.2); }
    }
    this.slashFx = this.slashFx.filter((s) => now - s.born < s.ms);
    for (const s0 of this.slashFx) {
      const k = (now - s0.born) / s0.ms, al = 1 - k;
      // 方案一: map the old bright / pink secondary colours to soft paper tones
      const s = { ...s0, color: s0.color === 0xe8f2ff ? 0xf1e3c4 : s0.color === 0xe86a8a ? 0xc4955a : s0.color };
      this.noteWeaponColor('secondary', s.color);
      if (s.arc > 0) {
        const a0 = s.a - s.arc / 2, a1 = s.a + s.arc / 2, px = this.sim.px, py = this.sim.py;
        g.lineStyle(s.w + 3, PC.paper, 0.55 * al).beginPath().arc(px, py, s.r1 + 1, a0, a1, false).strokePath();
        g.fillStyle(s.color, 0.26 * al).beginPath().arc(px, py, s.r1, a0, a1, false).arc(px, py, s.r0, a1, a0, true).closePath().fillPath();
        g.lineStyle(s.w, s.color, al).beginPath().arc(px, py, s.r1, a0, a1, false).strokePath();
        g.lineStyle(1, PC.pageShade, 0.6 * al).beginPath().arc(px, py, (s.r0 + s.r1) / 2, a0 + 0.08, a1 - 0.08, false).strokePath();
        for (const aa of [a0, a1]) {
          const tx = px + Math.cos(aa) * s.r1, ty = py + Math.sin(aa) * s.r1;
          paperShape(g, [{ x: tx + Math.cos(aa) * 5, y: ty + Math.sin(aa) * 5 }, { x: tx - Math.sin(aa) * 2.5 - Math.cos(aa) * 6, y: ty + Math.cos(aa) * 2.5 - Math.sin(aa) * 6 }, { x: tx + Math.sin(aa) * 2.5 - Math.cos(aa) * 6, y: ty - Math.cos(aa) * 2.5 - Math.sin(aa) * 6 }], PC.parchment2, { alpha: 0.85 * al, border: 1.2, shadow: false });
        }
      } else {
        const ux = Math.cos(s.a), uy = Math.sin(s.a), len = s.r1 * Math.min(1, k * 3), px = this.sim.px, py = this.sim.py;
        const rib: Array<{ x: number; y: number }> = [];
        for (let i = 0; i <= 10; i++) { const t = i / 10, d = s.r0 + (len - s.r0) * t, wob = Math.sin(t * 7 - k * 5) * 3 * t; rib.push({ x: px + ux * d - uy * wob, y: py + uy * d + ux * wob }); }
        paperStroke(g, rib, s.w, s.color, 0.9 * al, 1.5);
        for (let i = 2; i < 9; i += 2) g.lineStyle(0.8, PC.goldLt, 0.6 * al).lineBetween(rib[i].x - uy * 2, rib[i].y + ux * 2, rib[i + 1].x + uy * 2, rib[i + 1].y - ux * 2);
        this.noteWeaponColor('secondary', 0xf4ecd0);
        const ex = px + ux * len, ey = py + uy * len;
        paperShape(g, [{ x: ex + ux * 6, y: ey + uy * 6 }, { x: ex - uy * 3.5, y: ey + ux * 3.5 }, { x: ex - ux * 4, y: ey - uy * 4 }, { x: ex + uy * 3.5, y: ey - ux * 3.5 }], PC.goldLt, { alpha: 0.9 * al, border: 1.3, shadow: false });
      }
    }
    for (const b of this.sim.playerBolts) {
      const sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp;
      for (let i = 1; i <= 3; i++) g.fillStyle(i === 1 ? PC.indigoLt : PC.parchment2, 0.42 - i * 0.1).fillCircle(b.x - ux * (7 + i * 5), b.y - uy * (7 + i * 5), 2.2 - i * 0.45);
      drawInkDart(g, b.x, b.y, b.vx, b.vy, b.r);
    }
    if (this.sim.shield > 0 && !this.sim.dead) {
      drawShieldJacket(g, this.sim.px, this.sim.py, now);
    }
    // enemy telegraphs: red, fill grows until the attack lands
    for (const e of this.sim.enemies) {
      if (e.sweep) {
        const sw = e.sweep, sk = Math.min(1, sw.t / Math.max(1, sw.total));
        const curA = sw.a0 + (sw.a1 - sw.a0) * sk;
        const x1 = e.x + Math.cos(curA) * sw.len, y1 = e.y + Math.sin(curA) * sw.len;
        g.lineStyle(12, 0xff5a28, 0.35).lineBetween(e.x, e.y, x1, y1);
        g.lineStyle(5, 0xffb848, 0.92).lineBetween(e.x, e.y, x1, y1);
        g.lineStyle(2, 0xfff0c0, 0.95).lineBetween(e.x, e.y, x1, y1);
      }
      if (e.wave) {
        g.lineStyle(10, 0xff5838, 0.28).strokeCircle(e.wave.x, e.wave.y, e.wave.r);
        g.lineStyle(3.5, 0x7cb0f0, 0.9).strokeCircle(e.wave.x, e.wave.y, e.wave.r);
      }
      const t = e.tele;
      if (!t) continue;
      const k = Math.min(1, t.k);
      const flash = this.teleFlash(t), blink = flash && Math.floor(now / 45) % 2 === 0;
      if (t.spots && t.spots.length) {
        for (const s of t.spots) {
          g.fillStyle(0xff3a2a, 0.12 + 0.28 * k).fillCircle(s.x, s.y, s.r * (0.35 + 0.65 * k));
          g.lineStyle(2.5, 0xff4a3d, 0.6 + 0.4 * k).strokeCircle(s.x, s.y, s.r);
          if (flash) g.lineStyle(2.5, 0xffffff, blink ? 0.95 : 0.5).strokeCircle(s.x, s.y, s.r);
        }
      } else if (t.kind === 'circle') {
        if (t.innerR) {
          g.lineStyle(3, 0xff4a3d, 0.55 + 0.4 * k).strokeCircle(t.x, t.y, t.r);
          g.fillStyle(0xff3a2a, 0.1 + 0.22 * k).fillCircle(t.x, t.y, t.innerR * (0.4 + 0.6 * k));
          g.lineStyle(2.5, 0xff6a4d, 0.7 + 0.3 * k).strokeCircle(t.x, t.y, t.innerR);
          g.lineStyle(2, 0xff4a3d, 0.45 + 0.4 * k).strokeCircle(t.x, t.y, t.innerR + (t.r - t.innerR) * k);
        } else {
          g.fillStyle(0xff3a2a, 0.12 + 0.28 * k).fillCircle(t.x, t.y, t.r * (0.35 + 0.65 * k));
          g.lineStyle(3, 0xff4a3d, 0.6 + 0.4 * k).strokeCircle(t.x, t.y, t.r);
        }
        if (flash) { g.fillStyle(0xffffff, blink ? 0.45 : 0.2).fillCircle(t.x, t.y, t.r); g.lineStyle(3, 0xffffff, 0.95).strokeCircle(t.x, t.y, t.r); }
      } else if (t.arcDeg && t.angles.length) {
        const a0 = t.angles[0], half = Phaser.Math.DegToRad(t.arcDeg / 2);
        g.fillStyle(0xff3a2a, 0.12 + 0.24 * k);
        g.slice(e.x, e.y, t.len * (0.35 + 0.65 * k), a0 - half, a0 + half, false);
        g.fillPath();
        g.lineStyle(2.5, 0xff4a3d, 0.65 + 0.35 * k);
        g.slice(e.x, e.y, t.len, a0 - half, a0 + half, false);
        g.strokePath();
        if (flash) { g.lineStyle(2.5, 0xffffff, blink ? 0.95 : 0.55); g.slice(e.x, e.y, t.len, a0 - half, a0 + half, false); g.strokePath(); }
      } else if (t.parallelOffset && t.angles.length) {
        const a = t.angles[0], ux = Math.cos(a), uy = Math.sin(a), px = -uy * t.parallelOffset, py = ux * t.parallelOffset;
        for (const sgn of [-1, 1]) {
          const x0 = e.x + px * sgn, y0 = e.y + py * sgn;
          g.lineStyle(Math.max(2, t.w), 0xff4a3d, 0.28).lineBetween(x0, y0, x0 + ux * t.len, y0 + uy * t.len);
          g.lineStyle(Math.max(2, t.w), 0xff4a3d, 0.5 + 0.5 * k).lineBetween(x0, y0, x0 + ux * t.len * k, y0 + uy * t.len * k);
          if (flash) g.lineStyle(Math.max(2, t.w), 0xffffff, blink ? 0.95 : 0.55).lineBetween(x0, y0, x0 + ux * t.len, y0 + uy * t.len);
        }
      } else {
        for (const a of t.angles) {
          const ux = Math.cos(a), uy = Math.sin(a), x0 = e.x, y0 = e.y;
          g.lineStyle(Math.max(2, t.w), 0xff4a3d, 0.28).lineBetween(x0, y0, x0 + ux * t.len, y0 + uy * t.len);
          g.lineStyle(Math.max(2, t.w), 0xff4a3d, 0.5 + 0.5 * k).lineBetween(x0, y0, x0 + ux * t.len * k, y0 + uy * t.len * k);
          if (flash) g.lineStyle(Math.max(2, t.w), 0xffffff, blink ? 0.95 : 0.55).lineBetween(x0, y0, x0 + ux * t.len, y0 + uy * t.len);
        }
      }
    }
    for (const e of this.sim.enemies) {
      if (e.def.behavior !== 'guardian' || e.spawnLeft > 0 || this.sim.tuning.feel.boss.bar) continue;
      const w = 64, f = Math.max(0, e.hp / e.maxHp);
      const by = e.y - e.def.size / 2 - 12;
      g.fillStyle(UI.shadow, 0.25).fillRoundedRect(e.x - w / 2 - 2.5, by - 1.5 + 1.5, w + 7, 10, 2);
      g.fillStyle(UI.edge, 1).fillRoundedRect(e.x - w / 2 - 3, by - 2, w + 6, 10, 2);
      g.fillStyle(0x2a1d14, 1).fillRect(e.x - w / 2 - 1, by, w + 2, 6);
      g.fillStyle(e.phase2 ? 0xc8643c : 0xa8503a, 1).fillRect(e.x - w / 2, by + 1, w * f, 4);
    }
    // expanding rings (slam shockwaves, blasts)
    this.rings = this.rings.filter((r) => now - r.born < r.ms);
    for (const r of this.rings) {
      const k = (now - r.born) / r.ms, rad = r.r0 + (r.r1 - r.r0) * k;
      if (r.paper) {
        drawPaperRing(g, r.x, r.y, rad, k, r.paper, r.color);
      } else {
        g.lineStyle(4, r.color, 1 - k).strokeCircle(r.x, r.y, rad);
        g.fillStyle(r.color, 0.18 * (1 - k)).fillCircle(r.x, r.y, rad);
      }
    }
    // player secondary FX
    if (this.sim.sec.state === 'charge' && !this.sim.dead) {
      const sd = this.sim.secDef(), f = Math.min(1, this.sim.sec.t / (sd.chargeMs ?? 700));
      const rad = Phaser.Math.Linear(sd.minRadiusPx ?? 56, sd.radiusPx ?? 104, Math.max(sd.minPower ?? 0.35, f));
      const full = f >= 1;
      g.fillStyle(0xd9a441, 0.08 + 0.14 * f).fillCircle(this.sim.px, this.sim.py, rad * f);
      const tn = 18;
      for (let i = 0; i < tn; i++) {
        const an = (i / tn) * Math.PI * 2, c = Math.cos(an), sn = Math.sin(an);
        g.lineStyle(full ? 5 : 3.4, PC.paper, 0.75).lineBetween(this.sim.px + c * (rad - 3), this.sim.py + sn * (rad - 3), this.sim.px + c * (rad + 3), this.sim.py + sn * (rad + 3));
        g.lineStyle(full ? 2.6 : 1.6, full ? PC.goldLt : 0xd9a441, 0.9).lineBetween(this.sim.px + c * (rad - 3), this.sim.py + sn * (rad - 3), this.sim.px + c * (rad + 3), this.sim.py + sn * (rad + 3));
      }
    }
    if (this.sim.sec.state === 'thrust') {
      const ux = this.sim.sec.dx, uy = this.sim.sec.dy;
      this.noteWeaponColor('quill', 0xe9dcc0); this.noteWeaponColor('quill', 0xf4ecd0);
      const tx0 = this.sim.sec.sx, ty0 = this.sim.sec.sy, hx = this.sim.px + ux * 10, hy = this.sim.py + uy * 10;
      paperStroke(g, [{ x: tx0, y: ty0 }, { x: hx, y: hy }], 6, 0xe9dcc0, 0.6, 1.6);
      const tipx = this.sim.px + ux * 28, tipy = this.sim.py + uy * 28;
      paperShape(g, [{ x: tipx, y: tipy }, { x: hx - uy * 5, y: hy + ux * 5 }, { x: this.sim.px + ux * 6 - uy * 3, y: this.sim.py + uy * 6 + ux * 3 }, { x: this.sim.px + ux * 6 + uy * 3, y: this.sim.py + uy * 6 - ux * 3 }, { x: hx + uy * 5, y: hy - ux * 5 }], PC.parchment, { border: 1.6, shadow: false });
      g.lineStyle(1, PC.indigoLt, 0.8).lineBetween(this.sim.px + ux * 8, this.sim.py + uy * 8, tipx - ux * 3, tipy - uy * 3);
    }
    if (this.fanFx) {
      const k = (now - this.fanFx.born) / 160;
      if (k >= 1) this.fanFx = null;
      else {
        const f = this.fanFx;
        const px = this.sim.px, py = this.sim.py, R = f.len * (0.35 + 0.4 * k), n = 6;
        for (let i = 0; i < n; i++) {
          const a0 = f.a - f.spread / 2 + (f.spread * i) / n, a1 = a0 + f.spread / n;
          g.fillStyle(i % 2 ? PC.indigoLt : PC.parchment2, 0.34 * (1 - k)).beginPath().moveTo(px, py).arc(px, py, R, a0, a1, false).closePath().fillPath();
          g.lineStyle(1, PC.paper, 0.45 * (1 - k)).lineBetween(px + Math.cos(a0) * 14, py + Math.sin(a0) * 14, px + Math.cos(a0) * R, py + Math.sin(a0) * R);
        }
        g.lineStyle(2.4, PC.paper, 0.5 * (1 - k)).beginPath().arc(px, py, R, f.a - f.spread / 2, f.a + f.spread / 2, false).strokePath();
      }
    }
    const p = this.pickupGfx.clear();
    const bob = Math.sin(now / 220) * 3;
    const ps = this.artOn ? this.pickupSprites : null;
    ps?.begin();
    for (const d of this.sim.drops) {
      if (d.roomId !== this.sim.roomId || this.sim.mode !== 'dungeon') continue;
      const c = cardById(d.cardId);
      const col = c ? RARITY_COLOR[c.rarity] : 0xffffff;
      p.fillStyle(PC.goldLt, 0.12).fillCircle(d.x, d.y + bob, 16);
      if (ps && c && this.cardArt(c.id)) {
        drawCardDrop(p, d.x, d.y + bob, 20, 24, col);
        ps.put(this.cardArt(c.id)!, d.x, d.y + bob, 20);
        continue;
      }
      drawCardDrop(p, d.x, d.y + bob, 14, 18, col);
    }
    for (const d of this.sim.itemDrops) {
      if (d.roomId !== this.sim.roomId || this.sim.mode !== 'dungeon') continue;
      const file = ps ? this.manifest.entities[`item:${d.itemId}`]?.layers?.[0]?.file : undefined;
      if (ps && file) {
        const def = itemById(d.itemId), big = d.itemId.endsWith('_large');
        const ic = def ? cssToInt(def.color) : 0xffffff;
        p.fillStyle(ic === 0xe0504a ? PC.goldLt : ic, 0.14 + 0.06 * Math.sin(this.time.now / 200)).fillCircle(d.x, d.y, 17 * (big ? 1.3 : 1));
        groundShadow(p, d.x, d.y + 11, 22 * (big ? 1.25 : 1), 6.5, 0.32);
        ps.put(file, d.x, d.y + bob, big ? 30 : 24);
      } else this.drawItemGlyph(p, d.itemId, d.x, d.y, bob);
    }
    for (const w of this.sim.groundWeapons) {
      if (w.roomId !== this.sim.roomId) continue;
      p.fillStyle(PC.goldLt, 0.14 + 0.06 * Math.sin(now / 200)).fillCircle(w.x, w.y, 18);
      groundShadow(p, w.x, w.y + 12, 24, 7, 0.3);
      this.drawWeaponGlyph(p, w.weapon, w.x, w.y + bob);
    }
    for (const ped of this.sim.pedestalsHere()) {
      const on = ped.weapon === this.sim.weaponId;
      drawPedestal(p, ped.x, ped.y, on);
      this.drawWeaponGlyph(p, ped.weapon, ped.x, ped.y - 6 + (on ? 0 : bob));
    }
    ps?.end();
  }

  private reloadTuning(): void {
    loadTuning()
      .then((nt) => {
        applyCombatTuning(nt);
        this.sim.tuning = nt;
        this.sim.enemyChase = nt.enemy.chase;
        this.sim.curSwing = this.sim.weaponStats(this.sim.weaponId);
        this.rebuildHearts();
        this.sim.syncBag();
        this.renderer2d?.player?.rect.setSize(nt.player.size, nt.player.size);
        for (const e of this.sim.enemies) { e.def = nt.enemyTypes[e.type] ?? e.def; (this.views.get(e.id) as EnemyView2D | undefined)?.rect?.setSize(e.def.size, e.def.size); }
      })
      .catch((e) => console.error(e));
  }

  private rebuildHearts(): void {
    this.heartsDrawnKey = '';
    this.drawHearts();
    this.hudText?.setX(Math.max(226, 48 + this.sim.maxHp() * 21 + 14));
    this.hudInfoTextLast = '';
  }

  private drawHearts(): void {
    if (!this.heartsGfx) return;
    const max = this.sim.maxHp(), hp = Math.max(0, this.sim.hp);
    const key = `${hp}/${max}`;
    if (key === this.heartsDrawnKey) return;
    this.heartsDrawnKey = key;
    const g = this.heartsGfx.clear();
    for (let i = 0; i < max; i++) paperHeart(g, 52 + i * 21, 13, 16.5, i < hp);
  }

  /** Wheel entries: 0 = main weapon, 1..3 = hotkey card slots that hold a card (empty slots skipped). */
  /** Bounds (game units) of every visible bottom-HUD object, plus the door rects and room rect, for the HUD overlap check. */
  private hudBounds(): Record<string, unknown> {
    const objs = this.children.list.filter((o) => { const d = (o as unknown as { depth: number }).depth; return d >= 20 && d < 30 && (o as unknown as { visible: boolean }).visible && typeof (o as unknown as { getBounds?: unknown }).getBounds === 'function'; });
    const rects = objs.map((o) => { const b = (o as unknown as Phaser.GameObjects.Components.GetBounds).getBounds(); return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), bottom: o.type }; })
      .filter((r) => r.w > 0 && r.h > 0 && r.y + r.h > 400 && r.y < 480 + HUD_STRIP && !(r.w >= 790 && r.h >= 470));
    const doors: Array<{ dir: string; x: number; y: number; w: number; h: number }> = [];
    if (this.sim.mode === 'dungeon') {
      const node = this.sim.layout.rooms[this.sim.roomId];
      for (const d of DIRS) if (node.doors[d] >= 0) {
        if (d === 'n') doors.push({ dir: d, x: 11 * TILE, y: 0, w: 3 * TILE, h: TILE });
        else if (d === 's') doors.push({ dir: d, x: 11 * TILE, y: (ROWS - 1) * TILE, w: 3 * TILE, h: TILE });
        else if (d === 'w') doors.push({ dir: d, x: 0, y: 6 * TILE, w: TILE, h: 3 * TILE });
        else doors.push({ dir: d, x: (COLS - 1) * TILE, y: 6 * TILE, w: TILE, h: 3 * TILE });
      }
    }
    return { rects, doors, room: { x: 0, y: 0, w: COLS * TILE, h: ROWS * TILE }, strip: { y: ROWS * TILE, h: HUD_STRIP }, canvas: { w: this.scale.gameSize.width / RES, h: this.scale.gameSize.height / RES } };
  }
  private drawWheelHud(): void {
    if (!this.wheelMark) return;
    const vis = this.sim.mode === 'dungeon';
    for (const o of [this.wheelWeaponBg, this.wheelWeaponIcon, this.wheelSelText, this.wheelMark]) o.setVisible(vis);
    if (this.wheelIconFor !== this.sim.weaponId) { this.wheelIconFor = this.sim.weaponId; this.wheelWeaponIcon.clear(); this.drawWeaponGlyph(this.wheelWeaponIcon, this.sim.weaponId as WeaponId, 368, HUD_ROW1); }
    const m = this.wheelMark.clear();
    const x = this.wheelSel === 0 ? 368 : 404 + (this.wheelSel - 1) * 36;
    m.lineStyle(4, UI.gold, 1).strokeRoundedRect(x - 19, HUD_ROW1 - 19, 38, 38, 6);
    m.fillStyle(UI.gold, 1).fillTriangle(x - 6, 481, x + 6, 481, x, 487);
    const id = this.wheelSel > 0 ? this.sim.cardHot[this.wheelSel - 1] : null, c = id ? cardById(id) : undefined;
    this.wheelSelText.setText(`滾輪切換 ▸ ${this.wheelSel + 1}：${c ? c.name : this.sim.weaponName(this.sim.weaponId)}（左鍵使用）`);
  }
  private wheelEntries(): number[] { return [0, ...this.sim.cardHot.map((id, i) => (id ? i + 1 : 0)).filter((n) => n > 0)]; }
  private cycleWheel(): void {
    const list = this.wheelEntries();
    const i = Math.max(0, list.indexOf(this.wheelSel));
    this.wheelSel = list[(i + 1) % list.length];
    this.wheelSteps++;
    this.showWheelPop();
  }
  /** ~0.6 s origami pop-up above the cat: mini icon of the selected weapon / card + its slot number. Pure view, never touches input. */
  private showWheelPop(): void {
    this.wheelPop?.destroy();
    const n = this.wheelSel, id = n > 0 ? this.sim.cardHot[n - 1] : null, c = id ? cardById(id) : undefined;
    const g = this.add.graphics();
    tiltedSticker(g, -17, -17, 34, 34, UI.pageWarm, -4, { r: 7, border: 4, shadow: 4.5, outline: 2.2 });
    if (n === 0) this.drawWeaponGlyph(g, this.sim.weaponId as WeaponId, 0, 0);
    g.fillStyle(UI.edge, 1).fillCircle(14, -14, 9);
    g.fillStyle(UI.gold, 1).fillCircle(14, -14, 7);
    const icon = this.add.text(0, 0, c ? c.icon : '', { fontFamily: FONT, fontSize: '15px', color: c ? RARITY_CSS[c.rarity] : '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5);
    const num = this.add.text(14, -14, `${n + 1}`, { fontFamily: FONT, fontSize: '10px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0.5);
    const box = this.add.container(this.sim.px, this.sim.py - 34, [g, icon, num]).setDepth(35).setData('vp', 'label');   // above the start-room hint box (34)
    this.wheelPop = box; this.wheelPopT = 0;
  }
  private updateWheelPop(dtMs: number): void {
    const b = this.wheelPop; if (!b) return;
    this.wheelPopT += dtMs;
    const t = this.wheelPopT;
    if (t >= 600) { b.destroy(); this.wheelPop = null; return; }
    const k = t < 120 ? 0.6 + 0.5 * (t / 120) : t < 200 ? 1.1 - 0.1 * ((t - 120) / 80) : 1;   // pop in with a small overshoot
    b.setScale(k).setAlpha(t > 420 ? 1 - (t - 420) / 180 : 1).setPosition(this.sim.px, this.sim.py - 34 - 8 * Math.min(1, t / 600));
  }

  /** Procedural papercraft obstacle (stacked paper blocks with a cream edge) used only when set-piece textures are missing. */
  private fallbackPieceKey(fl: number): string {
    const key = `wj-fallback-piece-${fl}`;
    if (this.textures.exists(key)) return key;
    const th = floorTheme(this.sim.mode, this.sim.floor);
    const g = this.make.graphics({ x: 0, y: 0 }, false);
    const W = 96, H = 84;
    g.fillStyle(0x07040a, 0.25).fillEllipse(W / 2 + 4, H - 6, W - 8, 14);
    g.fillStyle(0xf1e9d6, 1).fillRoundedRect(6, 8, W - 12, H - 16, 6);
    g.fillStyle(th.wall, 1).fillRoundedRect(10, 12, W - 20, H - 26, 4);
    g.fillStyle(th.rim, 1).fillRect(10, 12, W - 20, 10);
    g.lineStyle(2, 0xf4efe2, 0.9).strokeRoundedRect(6, 8, W - 12, H - 16, 6);
    for (let k = 1; k < 3; k++) { g.lineStyle(1.5, 0x000000, 0.25).lineBetween(12, 22 + k * 16, W - 12, 22 + k * 16); }
    g.generateTexture(key, W, H);
    g.destroy();
    return key;
  }

  private drawRoom(): void {
    const g = this.roomGfx.clear();
    const th = floorTheme(this.sim.mode, this.sim.floor);   // M3(c): 5 floor themes, floor 1 darkest
    const fl = this.sim.mode === 'dungeon' ? ((Math.max(1, this.sim.floor) - 1) % 5) + 1 : 0;
    const fent = fl ? this.manifest.entities[`floor:${fl}`] : undefined;
    const texKey = fent?.poses?.['tex-floor'] ? artKey(fent.poses['tex-floor']) : '';
    const hasTex = !!texKey && this.textures.exists(texKey);
    drawSmoothRoom(g, this.sim.grid, th, TILE, WALL, DOOR, this.sim.roomId * 31 + this.sim.floor, hasTex);   // M3: smooth papercraft, no checker
    // M3 dioramas: floor material texture underneath + set pieces inside shelf-block rectangles (never on walkable cells)
    if (hasTex) {
      if (!this.floorTex) this.floorTex = this.add.tileSprite(0, 0, COLS * TILE, ROWS * TILE, texKey).setOrigin(0, 0).setDepth(-1);
      this.floorTex.setTexture(texKey).setTileScale(0.5, 0.5).setVisible(false);
    } else this.floorTex?.setVisible(false);
    for (const im of this.pieceImgs) im.destroy();
    this.pieceImgs = []; this.fadePieces = []; this.dioramaInnerSlots = [];
    if (fl) {
      const names = Object.keys(fent?.poses ?? {}).filter((n) => !n.startsWith('tex-') && this.textures.exists(artKey(fent!.poses![n])));
      const tint = fl === 1 ? 0xc8beb4 : 0xffffff;   // floor 1 stays the darkest version
      const allSlots = setPieceSlots(this.sim.grid, TILE, WALL, this.sim.roomId * 13 + fl);
      this.dioramaInnerSlots = allSlots.filter((s) => s.inner);
      allSlots.forEach((sl, i) => {
        // never leave an obstacle as a bare dark square: if the floor's set-piece art is unavailable, draw a papercraft fallback piece
        // a cell with another obstacle cell directly below it gets a tall piece, so it still rises visibly above the piece in front
        let pool = names;
        if (sl.inner && sl.behind && names.length) {
          const tall = names.filter((n) => { const src = this.textures.get(artKey(fent!.poses![n])).getSourceImage() as { width: number; height: number }; return Math.min((sl.w + 4) / src.width, (sl.h + PIECE_RISE) / src.height) * src.height >= 40; });
          if (tall.length) pool = tall;
        }
        const key = pool.length ? artKey(fent!.poses![pool[hashPick(pool.length, sl.x, sl.y + i, this.sim.roomId + fl * 7)]]) : this.fallbackPieceKey(fl);
        // 3/4 view: the object's footprint is its wall cells (bottom edge = the rectangle's bottom); interior obstacles rise up to
        // PIECE_RISE px above their cells and are drawn over characters (depth 5.5) but fade whenever anything is behind them
        const im = this.add.image(sl.x + sl.w / 2, sl.y + sl.h + 2, key).setOrigin(0.5, 1).setDepth(sl.inner ? 5.5 : 1).setTint(tint);
        const k = sl.inner ? Math.min((sl.w + 4) / im.width, (sl.h + PIECE_RISE) / im.height) : Math.min((sl.w - 2) / im.width, (sl.h - 1) / im.height);
        im.setScale(k);
        im.setData('simBounds', { x: im.x - im.displayWidth / 2, y: im.y - im.displayHeight, w: im.displayWidth, h: im.displayHeight });
        im.setData('vp', 'piece');
        this.pieceImgs.push(im);
        if (sl.inner) this.fadePieces.push(im);
      });
    }
    this.decorLights = this.sim.mode === 'dungeon' ? drawDecor(g, this.sim.grid, th, TILE, WALL, this.sim.roomId * 17 + this.sim.floor * 101) : [];
    this.ambient?.reset();
    // (M3 3/4 view: the old per-tile bright rim made every obstacle a square box; outer rims are drawn continuously in drawSmoothRoom)
    for (const t of this.signLabels) t.destroy();
    this.signLabels = [];
    const p = this.propGfx.clear();
    // (2026-12-17: the start-room stone slab 「萬卷迷城」 at marker P was purely decorative and read as a tombstone; removed. Marker stays in the template.)
    for (const ped of this.sim.pedestalsHere()) {
      const stag = Math.round(ped.x / TILE - 0.5) % 4 === 0 ? 0 : 10;   // neighbouring labels sit at different heights so the longer names never touch
      this.signLabels.push(this.add.text(ped.x, ped.y + 24 + stag, this.sim.weaponName(ped.weapon), { fontFamily: FONT, fontSize: '11px', color: '#f4ecd0', backgroundColor: '#120c1ccc' }).setOrigin(0.5).setPadding(2, 0, 2, 0).setDepth(3).setData('vp', 'sign'));
    }
    // props: treasure page + exit stairs
    this.exitStairsDrawn = false;
    if (this.sim.mode === 'dungeon') {
      const node = this.sim.layout.rooms[this.sim.roomId];
      const tp = this.sim.findMarker('T');
      if (tp && node.type === 'treasure' && !this.sim.collected.has(this.sim.roomId)) {
        drawTreasurePage(p, tp.x, tp.y, this.time.now);   // 2026-12-26: layered papercraft page on a folded cardstock mat
      }
      const xp = this.sim.findMarker('X');
      if (xp && node.type === 'exit') {
        const open = this.sim.cleared.has(this.sim.roomId);
        drawExitStairs(p, xp.x, xp.y, open); this.exitStairsDrawn = true;   // 2026-12-27: papercraft stairs instead of a flat dark square
      }
    }
    this.drawDoors();
    this.drawTiltedBackdrop(th, hasTex ? texKey : null);
    this.projectStaticRoomObjects();
  }

  private drawArrow(g: Phaser.GameObjects.Graphics, cx: number, cy: number, d: Dir, size: number, color: number, alpha: number): void {
    const v = DIR_VEC[d];
    const tipX = cx + v.x * size, tipY = cy + v.y * size;
    const bx = cx - v.x * size * 0.6, by = cy - v.y * size * 0.6;
    const px = -v.y, py = v.x; // perpendicular
    g.fillStyle(color, alpha);
    g.fillTriangle(tipX, tipY, bx + px * size * 0.8, by + py * size * 0.8, bx - px * size * 0.8, by - py * size * 0.8);
  }

  /**
   * Doors are drawn every frame so they can pulse:
   * open = bright teal glowing archway in the wall gap + arrows pointing out; locked = red seal.
   * In the start room an arrow near the player points to the nearest door until the player leaves once.
   */
  private drawDoors(redraw = true): void {
    const g = this.doorGfx;
    if (redraw) g.clear();
    const pulse = 0.5 + 0.5 * Math.sin(this.doorPulse / 380);
    this.doorHintArrow = false;
    for (const d of this.sim.roomDoors()) {
      const r = this.sim.doorRect(d);
      if (this.sim.doorsLocked) {
        // locked: layered cardstock door board with an off-white paper trim, crossed walnut paper bars and a brass lock plate
        g.fillStyle(UI.shadow, 0.3).fillRect(r.x + 3, r.y + 2.5, r.w, r.h);
        g.fillStyle(UI.edge2, 1).fillRect(r.x, r.y, r.w, r.h);
        g.fillStyle(0x3a2a20, 1).fillRect(r.x + 2.5, r.y + 2.5, r.w - 5, r.h - 5);
        g.lineStyle(1, 0x5a4332, 1).strokeRect(r.x + 5, r.y + 5, r.w - 10, r.h - 10);
        const horiz = r.w >= r.h;
        for (const k of [-1, 1]) {   // crossed paper bars (pale cardstock over a darker thickness edge)
          const ax = k < 0 ? r.x + 7 : r.x + r.w - 7, bx = k < 0 ? r.x + r.w - 7 : r.x + 7;
          g.lineStyle(5, 0x1e150e, 0.8).lineBetween(ax + 1.5, r.y + 8.5, bx + 1.5, r.y + r.h - 5.5);
          g.lineStyle(3.5, 0xd8c49a, 1).lineBetween(ax, r.y + 7, bx, r.y + r.h - 7);
        }
        void horiz;
        g.fillStyle(UI.shadow, 0.3).fillRoundedRect(r.cx - 6 + 1.5, r.cy - 6 + 1.5, 13, 13, 3);
        g.fillStyle(UI.edge, 1).fillRoundedRect(r.cx - 7.5, r.cy - 7.5, 15, 15, 3);
        g.fillStyle(UI.brass, 1).fillRoundedRect(r.cx - 5.5, r.cy - 5.5, 11, 11, 2);
        g.fillStyle(0x2a1d14, 1).fillCircle(r.cx, r.cy - 1, 1.8).fillRect(r.cx - 0.9, r.cy - 1, 1.8, 4);
        continue;
      }
      // glow layers
      g.fillStyle(0x2ef2c0, 0.10 + 0.10 * pulse).fillRect(r.x - 10, r.y - 10, r.w + 20, r.h + 20);
      // layered paper-cut door frame: soft shadow, off-white cardstock trim, then the bright teal portal
      g.fillStyle(UI.shadow, 0.28).fillRect(r.x + 3, r.y + 2.5, r.w + 1, r.h + 1);
      g.fillStyle(UI.edge, 1).fillRect(r.x - 2, r.y - 2, r.w + 4, r.h + 4);
      g.fillStyle(0x0b2a26, 1).fillRect(r.x, r.y, r.w, r.h);
      g.fillStyle(0x2ef2c0, 0.35 + 0.3 * pulse).fillRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6);
      g.lineStyle(3, 0xb8fff0, 0.8 + 0.2 * pulse).strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      // arrows inside the room, just in front of the door, pointing out through it
      const v = DIR_VEC[d];
      const inX = r.cx - v.x * (d === 'n' || d === 's' ? r.h : r.w) * 0.9;
      const inY = r.cy - v.y * (d === 'n' || d === 's' ? r.h : r.w) * 0.9;
      const off = 4 * pulse;
      this.drawArrow(g, r.cx - v.x * TILE * 0.5 + v.x * off * 0, r.cy - v.y * TILE * 0.5, d, 9, 0xeafff8, 0.95);
      this.drawArrow(g, inX - v.x * (14 + off), inY - v.y * (14 + off), d, 11, 0x7fffd4, 0.55 + 0.4 * pulse);
    }
    // start-room hint arrow: from the player toward the nearest door
    if (this.sim.mode === 'dungeon' && !this.sim.leftStartOnce && this.sim.roomId === this.sim.layout.startId && !this.sim.dead && !this.sim.doorsLocked) {
      const doors = this.sim.roomDoors();
      if (doors.length) {
        let best = doors[0], bd = Infinity;
        for (const d of doors) { const r = this.sim.doorRect(d); const dist = Math.hypot(r.cx - this.sim.px, r.cy - this.sim.py); if (dist < bd) { bd = dist; best = d; } }
        const v = DIR_VEC[best];
        const bob = 5 * pulse;
        for (let i = 0; i < 2; i++) {
          const dist = 46 + i * 22 + bob;
          this.drawArrow(g, this.sim.px + v.x * dist, this.sim.py + v.y * dist, best, 10, 0x7fffd4, (i === 0 ? 0.9 : 0.5) * (0.6 + 0.4 * pulse));
        }
        this.doorHintArrow = true;
      }
    }
  }

  private startHintAvailable(): boolean {
    return this.sim.mode === 'dungeon' && !this.sim.leftStartOnce && !!this.sim.layout && this.sim.roomId === this.sim.layout.startId && !this.sim.dead;
  }
  private startHintVisible(): boolean { return this.startHintAvailable() && !this.startHintClosed; }
  private startHintChipVisible(): boolean { return this.startHintAvailable() && this.startHintClosed && !this.sim.isPaused(); }
  private inRect(p: { x: number; y: number }, r: { x: number; y: number; w: number; h: number }): boolean { return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h; }

  private pickupClick(): void {
    const w = this.sim.cursorWorld; if (!w || !this.sim.pickupOffer) return;
    const hit = this.pickupRects.find((r) => this.inRect(w, r));
    if (!hit) return;
    if (hit.act === 'take') this.sim.takePickup();
    else if (hit.act === 'leave') this.sim.leavePickup();
    else if (hit.act === 'convert') this.sim.convertPickup();
    else this.sim.replacePickup(hit.i);
  }

  /** Card drop pickup confirmation (2026-12-24, user): flat 2D parchment panel, pauses the sim while open. */
  private buildPickupPanel(): void {
    this.pickupUi?.destroy(); this.pickupRects = [];
    const d = this.sim.pickupOffer;
    if (!d) { this.pickupUi = null; return; }
    const c = cardById(d.cardId)!;
    const s = this.sim, full = s.binderFull(), dup = s.pickupBlockedDuplicate(), gold = s.tuning.cards.binderFullGold ?? 5;
    const items: Phaser.GameObjects.GameObject[] = [];
    const catLabel = cardCat(c) === 'event' ? '地圖／事件' : CAT_LABEL[cardCat(c)];
    const designated = c.kind === 'designated';
    const btnG = this.add.graphics();
    const btn = (x: number, y: number, w: number, h: number, label: string, act: 'take' | 'leave' | 'convert', fill: number, color = '#fbf5e6') => {
      paperButton(btnG, x, y, w, h, fill, { r: 8, border: 3, shadow: 3 });
      items.push(this.add.text(x + w / 2, y + h / 2, label, { fontFamily: FONT, fontSize: '16px', color, fontStyle: 'bold' }).setOrigin(0.5));
      this.pickupRects.push({ act, i: -1, x, y, w, h });
    };
    items.push(this.add.rectangle(400, 240, 800, 480, 0x18100a, 0.56));
    if (!full && !dup) {
      const px = 170, py = 70, pw = 460, ph = 330;
      items.push(this.add.rectangle(400, py + ph / 2, pw, ph, UI.page, 0.98).setStrokeStyle(2, UI.ink, 0));
      const ribG = this.add.graphics(); paperRibbon(ribG, 400, py + 24, 240, 32, UI.teal);
      paperCardFace(ribG, px + 84, py + 150, 102, 138, cardCat(c), designated);
      items.push(ribG);
      items.push(this.add.text(400, py + 24, '撿起這張書頁卡？', { fontFamily: FONT, fontSize: '18px', color: '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5));
      const art = this.cardArt(c.id);
      const pal = CAT_COLOR[designated ? 'designated' : cardCat(c)] ?? CAT_COLOR.buff;
      if (art) items.push(this.add.image(px + 84, py + 148, artKey(art)).setDisplaySize(56, 56));
      else items.push(this.add.text(px + 84, py + 148, c.icon, { fontFamily: FONT, fontSize: '36px', color: pal.css, fontStyle: 'bold' }).setOrigin(0.5));
      items.push(this.add.text(px + 84, py + 96, designated ? '★指定卡' : '一般卡', { fontFamily: FONT, fontSize: '11px', color: designated ? '#2d1b10' : '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5));
      const tx = px + 156;
      items.push(this.add.text(tx, py + 62, c.name, { fontFamily: FONT, fontSize: '22px', color: pal.css, fontStyle: 'bold' }));
      items.push(this.add.text(tx, py + 94, `分類：${catLabel}`, { fontFamily: FONT, fontSize: '14px', color: '#4a3424', fontStyle: 'bold' }));
      items.push(this.add.text(tx, py + 116, `稀有度：${RARITY_LABEL[c.rarity]}${c.active ? `　熱鍵卡・${c.active.uses} 次` : ''}`, { fontFamily: FONT, fontSize: '14px', color: '#4a3424' }));
      items.push(this.add.text(tx, py + 146, c.desc, { fontFamily: FONT, fontSize: '14px', color: '#2d1b10', lineSpacing: 4, wordWrap: { width: pw - 176, useAdvancedWrap: true } }));
      const have = s.owned.get(c.id) ?? 0;
      items.push(this.add.text(tx, py + 226, `收藏冊 ${s.binderCount()}/${s.binderMax()}${have ? `　已擁有 ×${have}（可疊加）` : ''}`, { fontFamily: FONT, fontSize: '13px', color: '#6b503b', fontStyle: 'bold' }));
      items.push(btnG);
      btn(px + 60, py + 262, 150, 42, '撿起', 'take', UI.teal, '#fbf5e6');
      btn(px + 250, py + 262, 150, 42, '放著不撿', 'leave', UI.slotLight, '#2d1b10');
      items.push(this.add.text(400, py + ph - 12, 'Esc = 放著不撿', { fontFamily: FONT, fontSize: '11px', color: '#6b503b' }).setOrigin(0.5));
    } else {
      const px = 70, py = 22, pw = 660, ph = 440;
      items.push(this.add.rectangle(400, py + ph / 2, pw, ph, UI.page, 0.98).setStrokeStyle(2, UI.ink, 0));
      const ribG = this.add.graphics(); paperRibbon(ribG, 400, py + 24, 300, 32, UI.gold); items.push(ribG, btnG);
      items.push(this.add.text(400, py + 24, dup ? '已經擁有這張指定卡' : `收藏冊已滿 (${s.binderCount()}/${s.binderMax()})`, { fontFamily: FONT, fontSize: '19px', color: '#2d1b10', fontStyle: 'bold' }).setOrigin(0.5));
      const meta = `${designated ? '指定卡' : '一般卡'} · ${catLabel} · ${RARITY_LABEL[c.rarity]}${c.active ? ` · 熱鍵卡 ${c.active.uses} 次` : ''}`;
      items.push(this.add.text(400, py + 52, `地上的卡片：${c.icon} ${c.name}　（${meta}）`, { fontFamily: FONT, fontSize: '15px', color: '#2a2018', fontStyle: 'bold' }).setOrigin(0.5));
      items.push(this.add.text(400, py + 68, c.desc, { fontFamily: FONT, fontSize: '13px', color: '#3a2a1a', align: 'center', wordWrap: { width: pw - 40, useAdvancedWrap: true } }).setOrigin(0.5, 0));
      if (!dup) {
        items.push(this.add.text(400, py + 344, `點選上面一張卡片來替換（替換掉的卡片會化為 ${gold} 墨錠）　［熱鍵N］= 放在熱鍵 N`, { fontFamily: FONT, fontSize: '13px', color: '#5a4a3a' }).setOrigin(0.5));
        const entries = s.binderEntries(), cw = 150, ch = 62, gx = 8, gy = 8;
        const x0 = 400 - (4 * cw + 3 * gx) / 2;
        entries.slice(0, 12).forEach((id, i) => {
          const e = cardById(id)!;
          const x = x0 + (i % 4) * (cw + gx), y = py + 116 + Math.floor(i / 4) * (ch + gy);
          items.push(this.add.rectangle(x + cw / 2, y + ch / 2, cw, ch, 0xf8f2e2, 1).setStrokeStyle(2, RARITY_COLOR[e.rarity]));
          items.push(this.add.text(x + cw / 2, y + 17, `${e.icon} ${e.name}`, { fontFamily: FONT, fontSize: '13px', color: '#2a2018', fontStyle: 'bold' }).setOrigin(0.5));
          const slot = s.cardHot.indexOf(id);
          const ec = cardCat(e) === 'event' ? '地圖／事件' : CAT_LABEL[cardCat(e)];
          const tags = `${e.kind === 'designated' ? '指定卡' : '一般卡'} · ${ec}${slot >= 0 ? `　［熱鍵${slot + 2}］` : ''}`;
          items.push(this.add.text(x + cw / 2, y + 42, tags, { fontFamily: FONT, fontSize: '11px', color: e.kind === 'designated' ? '#8a5a1a' : '#5a4a3a' }).setOrigin(0.5));
          this.pickupRects.push({ act: 'replace', i, x, y, w: cw, h: ch });
        });
      } else {
        items.push(this.add.text(400, py + 200, `指定卡每張只能擁有一次，可以把它轉成 ${gold} 墨錠，或放著不撿。`, { fontFamily: FONT, fontSize: '15px', color: '#5a4a3a' }).setOrigin(0.5));
      }
      const by = py + ph - 62;
      btn(dup ? 230 : 170, by, 200, 42, `轉成 ${gold} 墨錠`, 'convert', UI.indigo);
      btn(dup ? 440 : 430, by, 200, 42, '放著不撿', 'leave', UI.slotLight, '#2d1b10');
      items.push(this.add.text(400, py + ph - 10, 'Esc = 放著不撿', { fontFamily: FONT, fontSize: '11px', color: '#6a5a48' }).setOrigin(0.5));
    }
    this.pickupUi = this.add.container(0, 0, items).setDepth(64);
    dressPaperPanels(this, this.pickupUi);
  }

  private drawMinimap(): void {
    const g = this.minimap.clear();
    this.minimapRooms = 0;
    if (this.sim.mode !== 'dungeon') return;
    const cw = 18, ch = 12, gap = 4;
    const rooms = this.sim.layout.rooms;
    const known = new Set<number>(this.sim.visited);
    for (const id of this.sim.visited) for (const d of DIRS) if (rooms[id].doors[d] >= 0) known.add(rooms[id].doors[d]);
    const maxGx = Math.max(...rooms.map((r) => r.gx)), maxGy = Math.max(...rooms.map((r) => r.gy));
    const w = (maxGx + 1) * (cw + gap) + gap, h = (maxGy + 1) * (ch + gap) + gap;
    const ox = 800 - w - 6, oy = 4;
    tiltedSticker(g, ox, oy, w, h, UI.page, 1.8, { r: 7, border: 4, shadow: 5, fold: 12, outline: 2.3 });
    const pos = (r: RoomNode) => ({ x: ox + gap + r.gx * (cw + gap), y: oy + gap + r.gy * (ch + gap) });
    // corridors
    for (const id of known) {
      const r = rooms[id];
      const p = pos(r);
      if (rooms[id].doors.e >= 0 && known.has(r.doors.e)) g.fillStyle(UI.inkSoft, 1).fillRect(p.x + cw, p.y + ch / 2 - 1.5, gap, 3);
      if (rooms[id].doors.s >= 0 && known.has(r.doors.s)) g.fillStyle(UI.inkSoft, 1).fillRect(p.x + cw / 2 - 1.5, p.y + ch, 3, gap);
    }
    for (const id of known) {
      const r = rooms[id];
      const p = pos(r);
      const visited = this.sim.visited.has(id);
      const cur = id === this.sim.roomId;
      const fill = cur ? 0xffffff : visited ? 0xdec89e : 0xa3937e;
      g.fillStyle(fill, 1).fillRoundedRect(p.x, p.y, cw, ch, 2);
      if (!cur) { g.fillStyle(UI.shadow, visited ? 0.16 : 0.22).fillRoundedRect(p.x + 0.8, p.y + 1, cw, ch, 2); g.fillStyle(fill, 1).fillRoundedRect(p.x, p.y, cw, ch, 2); }
      else { g.fillStyle(UI.teal, 1).fillRoundedRect(p.x - 1.5, p.y - 1.5, cw + 3, ch + 3, 3); g.fillStyle(fill, 1).fillRoundedRect(p.x, p.y, cw, ch, 2); }
      const icon = r.type === 'exit' ? UI.gold : r.type === 'treasure' && !this.sim.collected.has(id) ? UI.sky : r.type === 'start' ? UI.green : -1;
      if (icon >= 0) g.fillStyle(icon, 1).fillCircle(p.x + cw / 2, p.y + ch / 2, 2.5);
      if (visited && r.type === 'combat' && !this.sim.cleared.has(id)) g.fillStyle(UI.indigo, 1).fillRect(p.x + 1.5, p.y + 1.5, 3, 3);
      this.minimapRooms++;
    }
  }

  private render(): void {
    if (this.sim.quiet || this.renderMode === 'null') return;
    this.doorPulse = this.time.now;
    this.drawDoors();
    this.hintBox.setVisible(this.startHintVisible());
    this.hintChip.setVisible(this.startHintChipVisible());
    if (this.sim.pickupOffer !== this.pickupUiFor) { this.pickupUiFor = this.sim.pickupOffer; if (this.sim.pickupOffer) this.buildPickupPanel(); else { this.pickupUi?.destroy(); this.pickupUi = null; this.pickupRects = []; } }
    this.views.sync(this.entityStates(), 0, { nowMs: this.time.now, debug: this.debugOn, softHitFlash: true });   // 方案一: every weapon uses the soft warm parchment hit tint
    this.deathOverlay.setVisible(this.sim.dead);
    this.victoryUi.setVisible(this.sim.won);
    this.debugText.setVisible(this.debugOn && !this.sim.dead);

    this.drawTraps();
    this.drawAimAndSlash();
    this.drawFx();
    this.drawStatusOverlays();
    this.drawExpansion();
    this.renderStatusHud();

    this.projectiles?.sync([...this.sim.bolts, ...this.sim.playerBolts], new Set<object>(this.sim.playerBolts));   // player bolts: papercraft ink darts in drawFx
    this.drawIntents();
    this.drawBossBar();
    this.renderPops();

    this.drawHearts();
    this.renderStaminaHud();
    const cdFrac = this.sim.cooldownLeft > 0 ? this.sim.cooldownLeft / this.sim.tuning.dodge.cooldownMs : 0;
    this.cdBar.setPosition(this.sim.px, this.sim.py - this.sim.tuning.player.size / 2 - 8).setSize(24 * cdFrac, 3).setVisible(cdFrac > 0);
    const hudStr = this.sim.mode === 'dungeon'
      ? `第${this.sim.floor}/${this.sim.runFloors}層 · 書頁 ${this.sim.pages} · 墨錠 ${this.sim.gold} · ${this.sim.weaponName(this.sim.weaponId)}`
      : `FEEL TEST ROOM · ${this.sim.weaponName(this.sim.weaponId)}`;
    if (hudStr !== this.hudInfoTextLast) {
      this.hudInfoTextLast = hudStr;
      this.hudText.setText(hudStr);
      const g = this.hudInfoG.clear();
      const bx = this.hudText.x - 4, bw = Math.min(440, Math.max(160, this.hudText.width + 8));
      tiltedSticker(g, bx, 4, bw, 27, UI.pageWarm, 1.1, { r: 8, border: 4, shadow: 5, outline: 2.3 });
    }
    const sd = this.sim.secDef();
    this.secHud.setText(`右鍵/K ${sd.name}${this.sim.secCd > 0 ? ' ' + (this.sim.secCd / 1000).toFixed(1) + 's' : ' 就緒'}`).setColor(this.sim.secCd > 0 ? '#7a624a' : '#1a756c');
    this.banner.setVisible(this.bannerLeft > 0 && !this.sim.dead && !(this.sim.leftStartOnce === false && this.sim.mode === 'dungeon'));

    this.projectFrameObjects();
    if (this.debugOn) {
      const t = this.sim.tuning;
      const room = this.sim.mode === 'dungeon' ? this.sim.layout.rooms[this.sim.roomId] : null;
      this.debugText.setText([
        `FPS ${this.game.loop.actualFps.toFixed(0)}  state ${this.sim.state}  inv ${this.sim.isInvulnerable() ? 'Y' : 'N'}`,
        this.sim.mode === 'dungeon'
          ? `seed ${this.sim.seed}  floor ${this.sim.floor}  room #${this.sim.roomId} ${room!.type} (${this.sim.template.id})`
          : `mode feel  room ${this.sim.template.id}`,
        `enemies ${this.sim.enemies.length}  doors ${this.sim.doorsLocked ? 'LOCKED' : 'open'}  cleared ${this.sim.cleared.size}/${this.sim.mode === 'dungeon' ? this.sim.layout.rooms.length : 0}`,
        `pos ${this.sim.px.toFixed(0)},${this.sim.py.toFixed(0)}  vel ${this.sim.vx.toFixed(0)},${this.sim.vy.toFixed(0)}  hp ${this.sim.hp}/${this.sim.maxHp()}`,
        `dodge t=${this.sim.dodgeT.toFixed(0)}ms cd=${this.sim.cooldownLeft.toFixed(0)}ms  atk cd=${this.sim.attackCd.toFixed(0)}ms`,
        `[player] speed ${t.player.maxSpeed} accel ${t.player.accel} fric ${t.player.friction}`,
        `[dodge] dist ${t.dodge.distance} dur ${t.dodge.durationMs} iframe ${t.dodge.iFrameStartMs}-${t.dodge.iFrameEndMs} cd ${t.dodge.cooldownMs} buf ${t.dodge.inputBufferMs}`,
        `[hit] inv ${t.hit.invulnMs} kb ${t.hit.knockbackSpeed} stun ${t.hit.stunMs}`,
        `[weapon] ${this.sim.weaponId} dmg ${this.sim.curSwing.damage} range ${this.sim.curSwing.rangePx} arc ${this.sim.curSwing.arcDeg} cd ${this.sim.curSwing.cooldownMs} hitstop ${this.sim.curSwing.hitStopMs} combo ${this.sim.comboStep} aim ${Math.round(Phaser.Math.RadToDeg(Math.atan2(this.sim.aim.y, this.sim.aim.x)))}°`,
        `[cards] ${[...this.sim.owned].map(([id, n]) => `${id}x${n}`).join(' ') || '-'}  syn ${this.sim.stats.synergies.join(',') || '-'}`,
        `[enemy] chase ${this.sim.enemyChase} kb ${t.enemy.knockbackSpeed} backoff ${t.enemy.backoffMs} sep ${t.enemy.separationPx}`,
        `R = reload tuning.json  (dead: ENTER/SPACE restart)`,
      ]);
    }
  }


  /** M3 true 3/4 view (2026-12-24): wrap every world-space Graphics in ProjGfx so floor, traps, telegraphs, FX and
   *  swings render on the tilted ground plane without touching the simulation or any HUD/panel layer. */
  private setupViewProjection(): void {
    this.backdropGfx = this.add.graphics().setDepth(-2);
    this.dioramaFloorGfx = this.add.graphics().setDepth(0.45);
    this.dioramaWallGfx = this.add.graphics().setDepth(0.85);
    this.dioramaShadowGfx = this.add.graphics().setDepth(4.85);
    this.dioramaFrontGfx = this.add.graphics().setDepth(5.6);
    for (const g of [this.roomGfx, this.propGfx, this.doorGfx, this.trapGfx, this.trapSkinGfx, this.fxGfx, this.pickupGfx, this.aimGfx, this.slashGfx, this.xBack, this.xFront, this.nightGfx, this.statusGfx]) {
      new ProjGfx(g, 'ground').wrap();
    }
    if (this.ambient) new ProjGfx(this.ambient.g, 'ground').wrap();
  }

  /** Draw the room's 3/4 shell: tall back bookshelf wall above the tilted floor (y 0..TOP), sloped side wall returns,
   *  dark surround, front wall lip, and a subdivided Mesh2D carrying the floor texture with perspective foreshortening. */
  /** 2026-12-26: the cutaway papercraft diorama stage box now dresses every dungeon floor (1-5), each with its own theme. */
  private isDioramaFloor(): boolean {
    return this.sim.mode === 'dungeon' && this.sim.floor >= 1;
  }

  private drawTiltedBackdrop(th: ReturnType<typeof floorTheme>, texKey: string | null): void {
    const g = this.backdropGfx.clear();
    if (this.isDioramaFloor()) {
      const doors = this.sim.roomDoors();
      const doorRects: DioramaRoomInfo['doorRects'] = {};
      for (const d of doors) doorRects[d] = this.sim.doorRect(d);
      const info: DioramaRoomInfo = { floor: this.sim.floor, roomId: this.sim.roomId, tile: TILE, doors, doorRects, innerSlots: this.dioramaInnerSlots };
      const pal = dioramaTheme(info.floor).pal;
      drawDioramaBackdrop(g, pal);
      drawDioramaFloorLayer(this.dioramaFloorGfx, info, pal);
      drawDioramaWallLayer(this.dioramaWallGfx, info, pal);
      drawDioramaFrontLip(this.dioramaFrontGfx, info, pal);
    } else {
      this.dioramaFloorGfx.clear();
      this.dioramaWallGfx.clear();
      this.dioramaFrontGfx.clear();
      this.dioramaShadowGfx.clear();

    // dark paper-theatre surround behind the tilted room
    g.fillStyle(0x0b0812, 1).fillRect(0, 0, ROOM_W, ROOM_H);
    const tl = proj(0, 0), tr = proj(ROOM_W, 0), bl = proj(0, ROOM_H), br = proj(ROOM_W, ROOM_H);
    const fl = proj(TILE, TILE), fr = proj(ROOM_W - TILE, TILE);
    // tall back bookshelf wall rising vertically from the back floor edge (y = TOP) up to y = 0
    g.fillStyle(th.wall, 1).fillRect(tl.x, 0, tr.x - tl.x, tl.y + 2);
    // recessed shelf rows + varied book spines along the tall back wall (purely decorative, no red)
    const wallW = tr.x - tl.x;
    for (const sy of [16, 40]) {
      g.fillStyle(th.wallShadow, 0.85).fillRect(tl.x + 6, sy, wallW - 12, 20);
      g.fillStyle(th.rim, 0.55).fillRect(tl.x + 4, sy + 19, wallW - 8, 2.5);
      let bx = tl.x + 10, bi = sy * 13 + this.sim.roomId * 7 + this.sim.floor * 19;
      while (bx < tr.x - 14) {
        const h1 = Math.abs(Math.sin(bi * 12.9898) * 43758.5453) % 1;
        const h2 = Math.abs(Math.sin((bi + 3) * 78.233) * 43758.5453) % 1;
        const bw = 5 + Math.floor(h1 * 7), bh = 11 + Math.floor(h2 * 7);
        const col = th.books[Math.floor(h2 * th.books.length) % th.books.length];
        g.fillStyle(col, 0.92).fillRoundedRect(bx, sy + 19 - bh, bw, bh, 1.5);
        g.fillStyle(0xf4ecd0, 0.16).fillRect(bx + 1, sy + 19 - bh + 2, bw - 2, 1.5);
        bx += bw + 1.5; bi++;
      }
    }
    // crown moulding along the top + subtle shadow where back wall meets the floor
    g.fillStyle(th.wallShadow, 1).fillRect(tl.x, 0, wallW, 5);
    g.fillStyle(th.rim, 0.7).fillRect(tl.x, 5, wallW, 2);
    g.fillStyle(0x000000, 0.28).fillPoints([
      { x: fl.x, y: fl.y }, { x: fr.x, y: fr.y },
      { x: projX(ROOM_W - TILE, TILE * 2.1), y: projY(TILE * 2.1) }, { x: projX(TILE, TILE * 2.1), y: projY(TILE * 2.1) },
    ] as Phaser.Math.Vector2[], true);
    // sloped side-wall faces (left and right trapezoid flanks giving the room real wall thickness)
    g.fillStyle(th.wallShadow, 0.95)
      .fillPoints([{ x: tl.x, y: 0 }, { x: tl.x, y: tl.y }, { x: bl.x, y: bl.y }, { x: bl.x, y: bl.y - TOP }] as Phaser.Math.Vector2[], true)
      .fillPoints([{ x: tr.x, y: 0 }, { x: tr.x, y: tr.y }, { x: br.x, y: br.y }, { x: br.x, y: br.y - TOP }] as Phaser.Math.Vector2[], true);
    g.lineStyle(2, th.rim, 0.55)
      .lineBetween(tl.x, 0, bl.x, bl.y - TOP).lineBetween(tr.x, 0, br.x, br.y - TOP)
      .lineBetween(tl.x, tl.y, bl.x, bl.y).lineBetween(tr.x, tr.y, br.x, br.y);
    // front lip below the near wall
    g.fillStyle(th.wallShadow, 1).fillRect(bl.x, bl.y, br.x - bl.x, ROOM_H - bl.y);
    g.fillStyle(th.rim, 0.5).fillRect(bl.x, bl.y, br.x - bl.x, 2);

    }
    // perspective floor texture via Mesh2D (subdivided so trapezoidal perspective is smooth across every tile)
    if (texKey && this.textures.exists(texKey)) {
      const nx = 16, ny = 10, verts: number[] = [], idx: number[] = [];
      const tex = this.textures.get(texKey).getSourceImage() as { width: number; height: number };
      const uMax = (ROOM_W / Math.max(1, tex.width)) * 2, vMax = (ROOM_H / Math.max(1, tex.height)) * 2;
      for (let j = 0; j <= ny; j++) {
        const ty = j / ny, wy = ty * ROOM_H;
        for (let i = 0; i <= nx; i++) {
          const tx = i / nx, wx = tx * ROOM_W, sp = proj(wx, wy);
          verts.push(sp.x, sp.y, tx * uMax, ty * vMax);
        }
      }
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i, b = a + 1, c = a + (nx + 1), d = c + 1;
        idx.push(a, b, c, 0, b, d, c, 0);
      }
      if (!this.floorMesh) {
        this.floorMesh = this.add.mesh2d(0, 0, texKey, verts, idx, false).setDepth(-1);
        this.floorMesh.buildOrderedIndices(1);
        this.floorMesh.setUseOrderedIndices(true);
      } else {
        this.floorMesh.setTexture(texKey);
        this.floorMesh.vertices = verts;
      }
      this.floorMesh.setVisible(true);
    } else this.floorMesh?.setVisible(false);
  }

  /** Project static room objects (set pieces + pedestal labels) once per drawRoom(). */
  private projectStaticRoomObjects(): void {
    for (const im of this.pieceImgs) {
      const sb = im.getData('simBounds') as { x: number; y: number; w: number; h: number };
      const simX = sb.x + sb.w / 2, simY = sb.y + sb.h;
      const sp = proj(simX, simY), sc = scaleAt(simY);
      im.setPosition(sp.x, sp.y);
      im.setScale(im.scaleX * sc, im.scaleY * sc);
    }
    for (const t of this.signLabels) {
      const sp = proj(t.x, t.y);
      t.setPosition(sp.x, sp.y);
    }
  }

  /** Project per-frame upright entities, shadows, projectiles, sprite-pool items and labels onto the 3/4 ground plane. */
  private projectFrameObjects(): void {
    const move = (o: Phaser.GameObjects.GameObject & { x: number; y: number; scaleX?: number; scaleY?: number; setPosition: (x: number, y: number) => unknown; setScale?: (x: number, y?: number) => unknown; setDepth?: (d: number) => unknown }, kind: string) => {
      if (!o.active) return;
      const sy0 = o.y, sp = proj(o.x, sy0), sc = scaleAt(sy0);
      o.setPosition(sp.x, sp.y);
      if (kind === 'shadow' && o.setScale) {
        o.setScale((o.scaleX ?? 1) * sc, (o.scaleY ?? 1) * KY);
      } else if ((kind === 'feet' || kind === 'body') && o.setScale) {
        o.setScale((o.scaleX ?? 1) * sc, (o.scaleY ?? 1) * sc);
        // depth-sort characters by ground y inside the 5.0..5.48 band (below tall obstacles at 5.5, which fade when behind)
        if (o.setDepth) o.setDepth(5.0 + Math.max(0, Math.min(0.45, (sy0 / ROOM_H) * 0.45)));
      }
    };
    for (const child of this.children.list) {
      const kind = child.getData?.('vp') as string | undefined;
      if (!kind || kind === 'piece' || kind === 'sign' || kind === 'fx') continue;
      move(child as never, kind);
    }
    // pooled trap + pickup sprites
    for (const im of this.trapSprites?.usedImages() ?? []) {
      const sp = proj(im.x, im.y), sc = scaleAt(im.y);
      im.setPosition(sp.x, sp.y).setScale(im.scaleX * sc, im.scaleY * KY);
    }
    for (const im of this.pickupSprites?.usedImages() ?? []) {
      const sp = proj(im.x, im.y), sc = scaleAt(im.y);
      im.setPosition(sp.x, sp.y).setScale(im.scaleX * sc, im.scaleY * sc);
    }
    for (const b of this.projectiles?.objects() ?? []) {
      const sp = proj(b.x, b.y), sc = scaleAt(b.y);
      b.setPosition(sp.x, sp.y).setScale(sc);
    }
    if (this.isDioramaFloor()) {
      const sh: ShadowEntity[] = [];
      if (!this.sim.dead) sh.push({ x: this.sim.px, y: this.sim.py, w: this.sim.tuning.player.size, h: this.sim.tuning.player.size, dodging: this.sim.state === 'dodge', alpha: 1 });
      for (const e of this.sim.enemies) sh.push({ x: e.x, y: e.y, w: e.def.size, h: e.def.size, boss: e.def.behavior === 'guardian', alpha: e.spawnLeft > 0 ? 0.4 : 1 });
      drawDioramaEntityShadows(this.dioramaShadowGfx, sh, dioramaTheme(this.sim.floor).pal);
    }
  }

  /** Outline colour of an enemy: its active status first; otherwise the status it can inflict, so you know before it touches you. */
  private enemyStatusColor(e: Enemy): number {
    for (const id of ['stun', 'burn', 'poison', 'bleed', 'slow'] as StatusId[]) if (e.fx.has(id)) return statusDef(id).color;
    if (e.fx.list.length) return statusDef(e.fx.list[0].id).color;
    const inf = e.def.inflict;
    if (inf) for (const k of ['contact', 'bolt', 'blast', 'slam', 'ring'] as const) { const f = inf[k]; if (f && this.sim.floor >= f.fromFloor) return statusDef(f.status).color; }
    return -1;
  }

  private drawBodyStatus(g: Phaser.GameObjects.Graphics, x: number, y: number, h: number, set: StatusSet, vx = 0): void {
    const now = this.time.now;
    if (set.has('slow')) for (let i = 0; i < 3; i++) { const dx = -h + 4 + i * (h - 2), drop = (now / 6 + i * 13) % 12; g.fillStyle(0x2a6cff, 0.85).fillRect(x + dx, y + h + drop * 0.4, 3, 4 + drop * 0.3); }
    if (set.has('burn')) for (let i = 0; i < 3; i++) { const fx = x - h + 4 + i * (h - 2), fl = 6 + 4 * Math.abs(Math.sin(now / 70 + i * 2)); g.fillStyle(i === 1 ? 0xffd34a : 0xff6a00, 0.95).fillTriangle(fx - 4, y - h, fx + 4, y - h, fx, y - h - fl); }
    if (set.has('poison')) for (let i = 0; i < 3; i++) { const ph = ((now / 9 + i * 37) % 60) / 60; g.fillStyle(0x7ad33a, 0.85 * (1 - ph)).fillCircle(x - h + 4 + i * (h - 2) + Math.sin(ph * 6) * 2, y + h - ph * h * 1.6, 2.4); }
    if (set.has('bleed')) for (let i = 0; i < 2; i++) { const ph = ((now / 7 + i * 45) % 50) / 50; g.fillStyle(0xd0243c, 0.9 * (1 - ph)).fillCircle(x + (i ? 6 : -6) - vx * 0.01, y + h * 0.3 + ph * 16, 2.2); }
    if (set.has('stun')) for (let i = 0; i < 3; i++) { const an = now / 170 + i * 2.1; g.fillStyle(0xffe04a, 1).fillCircle(x + Math.cos(an) * 11, y - h - 7 + Math.sin(an) * 3, 2.6); }
    if (set.has('weaken')) { g.lineStyle(2, 0xa48ad0, 0.8).lineBetween(x - 5, y - h - 6, x, y - h - 1).lineBetween(x, y - h - 1, x + 5, y - h - 6); }
    if (set.has('fatigue')) { const ph = (now / 500) % 1; g.fillStyle(0x4fd8c0, 0.8 * (1 - ph)).fillCircle(x + 10, y - h - 2 - ph * 8, 2); }
  }

  /** One status chip: coloured glyph box + a timer bar, centred on (cx, cy). */
  private drawChip(g: Phaser.GameObjects.Graphics, cx: number, cy: number, s: { id: StatusId; left: number; total: number; stacks: number }): void {
    const d = statusDef(s.id), k = Math.max(0, Math.min(1, s.left / s.total));
    const blink = s.left < 700 && Math.floor(this.time.now / 110) % 2 === 0;
    g.fillStyle(0x14101c, 0.9).fillRect(cx - 6, cy - 6, 12, 12);
    g.fillStyle(d.color, blink ? 0.4 : 0.85).fillRect(cx - 5, cy - 5, 10, 10);
    g.fillStyle(0x000000, 0.6).fillRect(cx - 6, cy + 7, 12, 2);
    g.fillStyle(d.color, 1).fillRect(cx - 6, cy + 7, 12 * k, 2);
    for (let i = 1; i < s.stacks; i++) g.fillStyle(0xffffff, 1).fillRect(cx - 6 + (i - 1) * 4, cy - 8, 3, 2);
  }

  /** Squash springs (enemy wind-up crouch + release pop, hit squash) and the boss bar drain. Frozen during hit-stop. */
  private updateFeel(dtMs: number): void {
    if (this.renderMode === 'null') return;
    this.views.tick(this.entityStates(), dtMs);
    for (const e of this.sim.enemies) {
      if (e.def.behavior === 'guardian') {
        let b = this.bossDrain.get(e.id);
        if (!b) { b = new DrainBar(); this.bossDrain.set(e.id, b); }
        b.update(Math.max(0, e.hp), e.maxHp, dtMs, this.sim.tuning.feel.boss);
      }
    }
  }

  /** Snapshot for the entity views (status colour = the outline cue the 2D view shows). */
  private entityStates() { return entityStates(this.sim, (e) => this.enemyStatusColor(e)); }

  get heroActive(): boolean { return !!this.renderer2d?.player?.heroActive; }

  /** Everything the simulation announces (M2.10 event bus) is turned into pixels / sound here. */
  private onSimEvent(e: SimEvent): void {
    const vis = this.renderMode !== 'null';
    switch (e.type) {
      case 'hit':
        this.trackSecondary();
        if (e.id !== 0 && e.style !== 'dot') {
          const en = this.sim.enemies.find((q) => q.id === e.id);
          this.hitMemo.pending = { id: e.id, x: e.x, y: e.y, amount: e.amount, style: e.style, killed: !en, boss: en?.def.behavior === 'guardian', armorBroke: this.hitMemo.armorBroke };
          this.hitMemo.armorBroke = false;
        }
        if (vis) {
          this.popDamage(e.id === 0 ? -1 : e.id, e.x, e.y, e.amount, e.style, e.color, e.tag);
          if (!this.views.get(e.id)) { const st = this.entityStates().find((x) => x.id === e.id); if (st) this.views.touch(st); }
          this.views.event(e);
          if (e.id !== 0 && this.sim.enemies.find((q) => q.id === e.id)?.def.behavior === 'guardian') this.bossDrain.get(e.id)?.hit(this.sim.tuning.feel.boss);
        }
        break;
      case 'death':
        if (this.hitMemo.pending && this.hitMemo.pending.id === e.id) { this.hitMemo.pending.killed = true; if (e.kind === 'guardian' || e.kind === 'boss') this.hitMemo.pending.boss = true; }
        if (vis) this.views.event(e);
        break;
      case 'attack': case 'dodge': case 'statusChanged': case 'squash':
        if (vis) this.views.event(e);
        break;
      case 'feelTick': this.updateFeel(e.dtMs); break;
      case 'floatText': if (e.text === '紙甲破裂' || e.text === '護盾破裂') this.hitMemo.armorBroke = true;   if (vis) this.floatText(e.x, e.y, e.text, e.color); break;
      case 'sound': if (vis) this.beep(e.freq, e.ms, e.wave, e.vol, e.slideTo); break;
      case 'spark': {
        this.trackSecondary();
        const m = this.hitMemo.pending; this.hitMemo.pending = null;
        if (!vis) break;
        if (m) this.playTier(e.x, e.y, m.id, this.classifyHit(m, false));
        else this.spawnHitSpark(e.x, e.y, 1);   // floor-trap / arrow hits on enemies keep the light baseline
        break;
      }
      case 'burst': if (vis) this.fxBurst(e.x, e.y, e.r, e.color); break;
      case 'ring': {
        const paper = e.color === 0xbfe8ff ? 'push' : e.color === 0xffd27a ? 'blast' : (e.color === 0xf0c060 || e.color === 0xe8b04a) ? 'soft' : undefined;
        this.rings.push({ x: e.x, y: e.y, r0: e.r0, r1: e.r1, born: this.time.now, ms: e.ms, color: e.color === 0xf0c060 && e.r1 >= 50 ? 0xe6d6b4 : e.color, paper });
        break;
      }   // 巨型書 重壓 ring: soft parchment
      case 'slash': this.slashFx.push({ a: e.a, arc: e.arc, r0: e.r0, r1: e.r1, born: this.time.now, ms: e.ms, color: e.color, w: e.w }); break;
      case 'fan': this.fanFx = { a: e.a, spread: e.spread, len: e.len, born: this.time.now }; break;
      case 'shake': if (vis) this.cameras.main.shake(e.ms, e.intensity); break;
      case 'banner': this.showBanner(e.text); break;
      case 'roomChanged':
        for (const pool of [this.trapSprites, this.pickupSprites]) { pool?.begin(); pool?.end(); } this.drawRoom(); break;
      case 'minimapChanged': this.drawMinimap(); break;
      case 'doorsChanged': this.drawDoors(); break;
      case 'heartsChanged': this.rebuildHearts(); break;
      case 'cardsChanged': this.rebuildCardIcons(); break;
      case 'bagChanged': this.refreshBag(); break;
      case 'choiceOpened': this.buildChoiceUi(); break;
      case 'choiceClosed': this.closeChoiceUi(); break;
      case 'panelsClosed':
        this.panelUi?.destroy(); this.panelUi = null;
        this.bagDrag = false; this.bagRects = []; this.bagInfo = null;
        break;
      case 'runReset': this.rings = []; this.fanFx = null; this.slashFx = []; break;
      case 'entitiesCleared':
        this.hitMemo.pending = null; this.hitMemo.armorBroke = false;
        this.views.clearEnemies();
        this.bossDrain.clear();
        for (const p of this.pops) { p.t.setVisible(false); this.popPool.push(p.t); }
        this.pops = []; this.slashFx = [];
        break;
      case 'victory': this.victoryText.setText(this.sim.victorySummary()); break;
      case 'died': break;
    }
  }


  /** True during the last feel.boss.impactFlashMs of a telegraph: the shape blinks white right before it hits. */
  private teleFlash(t: Tele): boolean {
    return t.k > 0 && t.total * (1 - Math.min(1, t.k)) <= this.sim.tuning.feel.boss.impactFlashMs;
  }

  /** A damage number. Hits on the same target with the same style within mergeMs add into one number (scissors, whirl, DoTs). */
  private popDamage(eid: number, x: number, y: number, val: number, style: PopStyle, color: string, tag = ''): void {
    const D = this.sim.tuning.feel.damageNumbers;
    if (this.sim.quiet || !D.enabled || val < D.minShow) return;
    const now = this.time.now;
    const m = this.pops.find((p) => p.eid === eid && p.style === style && now - p.born < D.mergeMs);
    if (m) {
      m.val += val; m.born = now; m.t.setText(this.popText(m.val, style, m.tag || tag)); if (tag) m.tag = tag;
      this.popsMerged++;
      return;
    }
    if (this.pops.length >= D.max) { const old = this.pops.shift()!; old.t.setVisible(false); this.popPool.push(old.t); }
    const t = this.popPool.pop() ?? this.add.text(0, 0, '', { fontFamily: FONT, fontStyle: 'bold', stroke: '#f4ecd0', strokeThickness: 3 }).setOrigin(0.5).setDepth(40).setData('vp', 'label');
    const css = paperTextColor(color || (style === 'big' ? '#8a5a1a' : style === 'player' ? '#74552c' : '#2e2418'));
    t.setFontSize(style === 'big' ? 18 : style === 'dot' ? 11 : 14).setColor(css).setText(this.popText(val, style, tag)).setVisible(true).setAlpha(1);
    // slot avoidance: numbers still rising on the same target fan out left / right
    const busy = this.pops.filter((p) => p.eid === eid).length;
    const slot = [0, -14, 14, -26, 26][busy % 5];
    this.pops.push({ t, eid, style, val, born: now, x: x + slot, y, color: css, tag });
    this.popsCreated++;
  }

  private popText(v: number, style: PopStyle, tag: string): string {
    const n = style === 'player' ? `-${fmtDamage(v)}` : fmtDamage(v);
    return tag ? `${n} ${tag}` : n;
  }

  /** Bounce up, settle, drift, fade. */
  private renderPops(): void {
    const D = this.sim.tuning.feel.damageNumbers, now = this.time.now;
    this.pops = this.pops.filter((p) => {
      const k = (now - p.born) / D.durationMs;
      if (k >= 1) { p.t.setVisible(false); this.popPool.push(p.t); return false; }
      const hop = Math.sin(Math.min(1, k * 3) * Math.PI) * 9;
      const s = k < 0.12 ? 1.35 - (k / 0.12) * 0.35 : 1;
      p.t.setPosition(p.x, p.y - hop - D.risePx * k).setScale(s).setAlpha(k > 0.65 ? 1 - (k - 0.65) / 0.35 : 1);
      return true;
    });
  }

  /** What an enemy is about to do (intent tag). Mirrors the AI's own timers, so the tag never lies. */
  private intentOf(e: Enemy): Intent | null {
    if (!this.sim.tuning.feel.intents.enabled || e.spawnLeft > 0) return null;
    const d = e.def;
    const cd = (ms: number) => Math.max(0, Math.min(1, 1 - e.fireCd / Math.max(1, ms * e.cdm)));
    const alert = e.windupLeft > 0 || e.st === 'wind' || e.st === 'act';
    let kind: IntentKind = 'contact', n = 1, ready = 1;
    let inf: 'contact' | 'bolt' | 'blast' | 'slam' | 'ring' = 'contact';
    if (d.moveId && d.behavior !== 'guardian') {
      const m = d.moveId;
      ready = alert ? 1 : e.st === 'rec' ? 0 : cd(d.fireCooldownMs ?? 2000);
      if (m === 'pierce_dash' || m === 'front_lunge_snap') { kind = 'charge'; inf = 'contact'; }
      else if (m === 'fan_3way' || m === 'wide_scythe_cleave' || m === 'sweep_candle_beam') { kind = 'fan'; n = 3; inf = m === 'fan_3way' ? 'bolt' : 'slam'; }
      else if (m === 'cardinal_cross_pulse' || m === 'spiral_nova_6' || m === 'orbit_shield_launch' || m === 'diagonal_x_burst' || m === 'hollow_ring_wave') { kind = 'ring'; n = d.burstCount ?? 4; inf = 'bolt'; }
      else if (m === 'lob_arc_bomb' || m === 'ground_pillar_erupt' || m === 'vortex_pull_burst' || m === 'constellation_3spot' || m === 'summon_paper_motes') { kind = 'bomb'; inf = 'blast'; }
      else if (m === 'book_slam' || m === 'burrow_ambush' || m === 'leap_slam' || m === 'tri_fissure_line') { kind = 'slam'; inf = 'slam'; }
      else { kind = 'shoot'; inf = 'bolt'; }
      const fx = this.sim.enemyFx(e, inf);
      return { kind, n, ready, alert, color: fx ? statusDef(fx.status).color : -1 };
    }
    switch (d.behavior) {
      case 'ranged': kind = 'shoot'; inf = 'bolt'; ready = alert ? 1 : cd(d.fireCooldownMs ?? 1500); break;
      case 'spitter': kind = 'fan'; n = d.fan ?? 3; inf = 'bolt'; ready = alert ? 1 : cd(d.fireCooldownMs ?? 2300); break;
      case 'turret': {
        const ring = e.st === 'wind' ? (e.tele?.angles.length ?? 1) > 1 : (e.pat + 1) % 3 === 0;
        kind = ring ? 'ring' : 'shoot'; n = ring ? 8 : 1; inf = 'bolt'; ready = alert ? 1 : cd(d.fireCooldownMs ?? 2200); break;
      }
      case 'charger': kind = 'charge'; ready = alert ? 1 : e.st === 'rec' ? 0 : cd(d.fireCooldownMs ?? 1200); break;
      case 'bomber': {
        kind = 'bomb'; inf = 'blast';
        const dist = Math.hypot(this.sim.px - e.x, this.sim.py - e.y);
        ready = alert ? 1 : Math.max(0, Math.min(1, 1 - (dist - (d.triggerRangePx ?? 54)) / 180)); break;
      }
      case 'guardian': {
        const pats = this.sim.guardPatterns(e);
        const p = pats[(e.st === 'wind' || e.st === 'act' ? e.pat - 1 + pats.length * 10 : e.pat) % pats.length]; // winding: this move; otherwise: the next one
        kind = p === 'rain' ? 'slam' : p; inf = p === 'charge' ? 'contact' : p === 'rain' ? 'slam' : p;
        n = p === 'ring' ? (d.ringCount ?? 10) + (e.phase2 ? (d.phase2RingExtra ?? 0) : 0) : 1;
        const mult = e.phase2 ? (d.phase2PauseMult ?? 0.6) : 1;
        ready = alert ? 1 : e.st === 'move' ? Math.max(0, Math.min(1, e.stT / Math.max(1, (d.pauseMs ?? 1400) * e.cdm * mult))) : 0;
        break;
      }
      default: if (!this.sim.tuning.feel.intents.showContact) return null;
    }
    const fx = this.sim.enemyFx(e, inf);
    return { kind, n, ready, alert: alert && kind !== 'contact', color: fx ? statusDef(fx.status).color : -1 };
  }

  /** Small tag at each enemy's top-right corner: glyph = next move, ring = how soon, red blink = winding up now. */
  private drawIntents(): void {
    const g = this.statusGfx; // drawn after drawStatusOverlays (same layer, not cleared again)
    const now = this.time.now;
    for (const e of this.sim.enemies) {
      const it = this.intentOf(e);
      if (!it) continue;
      const h = e.def.size / 2;
      let cx = e.x + h + 9, cy = e.y - h + 1;
      if (cx > COLS * TILE - 12) cx = e.x - h - 9;
      cy = Math.max(12, cy);
      const blink = it.alert && Math.floor(now / 90) % 2 === 0;
      const bg = it.alert ? (blink ? 0xff3a2a : 0xa01e18) : 0x14101c;
      const edge = it.color >= 0 ? it.color : it.alert ? 0xffffff : 0x8a7f9c;
      g.fillStyle(bg, it.alert ? 1 : 0.85).fillRoundedRect(cx - 7, cy - 7, 14, 14, 3);
      g.lineStyle(it.color >= 0 ? 2 : 1, edge, 1).strokeRoundedRect(cx - 7, cy - 7, 14, 14, 3);
      if (it.kind !== 'contact') {
        const full = it.ready >= 1;
        g.lineStyle(2, it.alert ? 0xff4a3d : full ? 0xffd34a : 0xcfc3a0, it.alert ? 1 : 0.8);
        g.beginPath(); g.arc(cx, cy, 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, it.ready)); g.strokePath();
      }
      this.drawIntentGlyph(g, it, cx, cy, it.alert ? 0xffffff : it.color >= 0 ? it.color : 0xe8d9a8);
    }
  }

  private drawIntentGlyph(g: Phaser.GameObjects.Graphics, it: Intent, cx: number, cy: number, col: number): void {
    g.lineStyle(2, col, 1); g.fillStyle(col, 1);
    switch (it.kind) {
      case 'contact': g.lineBetween(cx - 4, cy + 3, cx - 1, cy - 4); g.lineBetween(cx - 1, cy + 3, cx + 2, cy - 4); g.lineBetween(cx + 2, cy + 3, cx + 5, cy - 4); break; // claw
      case 'shoot': g.lineBetween(cx - 4, cy, cx + 3, cy); g.fillTriangle(cx + 5, cy, cx + 1, cy - 3, cx + 1, cy + 3); break; // arrow
      case 'fan': for (const a of [-0.55, 0, 0.55]) g.lineBetween(cx - 4, cy + 3, cx - 4 + Math.cos(a - Math.PI / 4) * 9, cy + 3 + Math.sin(a - Math.PI / 4) * 9); break;
      case 'ring': g.strokeCircle(cx, cy, 2); for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2 + Math.PI / 4; g.lineBetween(cx + Math.cos(a) * 3, cy + Math.sin(a) * 3, cx + Math.cos(a) * 5.5, cy + Math.sin(a) * 5.5); } break;
      case 'charge': g.lineBetween(cx - 5, cy - 4, cx - 1, cy); g.lineBetween(cx - 1, cy, cx - 5, cy + 4); g.lineBetween(cx, cy - 4, cx + 4, cy); g.lineBetween(cx + 4, cy, cx, cy + 4); break; // >>
      case 'bomb': g.fillCircle(cx - 1, cy + 1, 3.5); g.lineBetween(cx + 1, cy - 2, cx + 4, cy - 5); break;
      case 'slam': g.lineBetween(cx, cy - 5, cx, cy + 1); g.fillTriangle(cx, cy + 3, cx - 3, cy - 1, cx + 3, cy - 1); g.lineBetween(cx - 5, cy + 5, cx + 5, cy + 5); break; // down onto ground
    }
  }

  private bossTarget(): Enemy | undefined {
    return this.sim.tuning.feel.boss.bar ? this.sim.enemies.find((e) => e.def.behavior === 'guardian' && e.spawnLeft <= 0) : undefined;
  }

  private bossInfo(): { visible: boolean; type: string; name: string; label: string; hp: number; maxHp: number; loss: number; notches: number[]; phase: number } {
    const e = this.bossTarget();
    if (!e) return { visible: false, type: '', name: '', label: '', hp: 0, maxHp: 0, loss: 0, notches: [], phase: 0 };
    const name = e.type === 'boss' ? '館長' : '守門者';
    const notches = e.def.phase2Hp ? [e.def.phase2Hp] : [];
    const label = notches.length ? `${name}　${e.phase2 ? '第二階段' : '第一階段'}` : name;
    return { visible: this.bossShown, type: e.type, name, label, hp: Math.max(0, e.hp), maxHp: e.maxHp, loss: this.bossDrain.get(e.id)?.loss ?? e.hp, notches, phase: e.phase2 ? 2 : 1 };
  }

  /** Top-of-room boss bar: fill, pale loss segment that holds then drains, phase notch, name + phase label. */
  private drawBossBar(): void {
    const g = this.bossGfx.clear();
    const e = this.bossTarget();
    this.bossShown = !!e && !this.sim.dead;
    this.bossLabel.setVisible(this.bossShown);
    if (!e || this.sim.dead) return;
    const info = this.bossInfo(), dr = this.bossDrain.get(e.id);
    const x0 = 250, w = 300, y0 = 48, h = 13;
    const f = info.hp / info.maxHp, lf = Math.max(f, info.loss / info.maxHp);
    // Paper Mario rolled parchment scroll plaque (indigo / violet boss fill — ZERO RED)
    for (const ex of [x0 - 22, x0 + w + 10]) {
      g.fillStyle(UI.shadow, 0.28).fillRoundedRect(ex + 2.5, y0 - 9 + 3, 12, 32, 4);
      g.fillStyle(UI.edge, 1).fillRoundedRect(ex - 1, y0 - 10, 14, 34, 5);
      g.fillStyle(UI.desk, 1).fillRoundedRect(ex + 1, y0 - 8, 10, 30, 3);
    }
    paperSheet(g, x0 - 14, y0 - 12, w + 28, 36, UI.page, { r: 6, border: 3, shadow: 3.5, outline: 1.8 });
    g.fillStyle(UI.slotLight, 1).fillRoundedRect(x0 - 1, y0 - 1, w + 2, h + 2, 3);
    g.fillStyle(UI.goldLt, 0.9).fillRect(x0, y0, w * lf, h);
    g.fillStyle(e.phase2 ? UI.violet : UI.indigo, 1).fillRect(x0, y0, w * f, h);
    g.fillStyle(0xffffff, 0.22).fillRect(x0, y0, w * f, 3);
    if (dr && dr.flash > 0) g.fillStyle(0xffffff, 0.55 * (dr.flash / 120)).fillRect(x0, y0, w * f, h);
    for (const n of info.notches) {
      const nx = x0 + w * n;
      g.fillStyle(UI.gold, 1).fillRect(nx - 1.5, y0 - 4, 3, h + 8);
      g.fillTriangle(nx - 4.5, y0 - 5, nx + 4.5, y0 - 5, nx, y0 - 1);
    }
    this.bossLabel.setText(info.label).setPosition(x0 + w / 2, y0 + h / 2).setStroke('#2d1b10', 3);
  }

  private drawStatusOverlays(): void {
    const g = this.statusGfx.clear();
    for (const e of this.sim.enemies) {
      if (!e.fx.list.length) continue;
      const h = e.def.size / 2;
      this.drawBodyStatus(g, e.x, e.y, h, e.fx, e.vx);
      const top = e.y - h - (e.def.behavior === 'guardian' ? 24 : 13);
      e.fx.list.forEach((s, i) => this.drawChip(g, e.x + (i - (e.fx.list.length - 1) / 2) * 14, top, s));
    }
    if (this.sim.dead) return;
    this.drawBodyStatus(g, this.sim.px, this.sim.py, 10, this.sim.pst, this.sim.vx);
    if (this.sim.ward > 0) {
      const k = Math.min(1, this.sim.ward / 1200), pulse = 0.6 + 0.4 * Math.sin(this.time.now / 90);
      g.lineStyle(2, 0xbfe8ff, (0.35 + 0.5 * k) * pulse).strokeCircle(this.sim.px, this.sim.py, 17);
    }
    const top = this.sim.py - 22;
    this.sim.pst.list.forEach((s, i) => this.drawChip(g, this.sim.px + (i - (this.sim.pst.list.length - 1) / 2) * 14, top, s));
  }

  /** Top-left status row (below the hearts): glyph, stacks, seconds left. Pooled text objects. */
  private renderStatusHud(): void {
    const list: Array<{ id: StatusId; left: number; stacks: number; label?: string }> = this.sim.dead ? [] : [...this.sim.pst.list];
    const rows = list.length + (this.sim.ward > 0 && !this.sim.dead ? 1 : 0);
    while (this.statusTexts.length < rows) this.statusTexts.push(this.add.text(0, 0, '', { fontFamily: FONT, fontSize: '12px', color: '#14101c', fontStyle: 'bold' }).setPadding(3, 1, 3, 1).setDepth(20));
    this.statusTexts.forEach((t, i) => {
      if (i >= rows) { t.setVisible(false); return; }
      if (i < list.length) {
        const s = list[i], d = statusDef(s.id);
        t.setText(`${d.icon}${s.stacks > 1 ? '×' + s.stacks : ''} ${(s.left / 1000).toFixed(1)}`).setBackgroundColor(d.css);
      } else t.setText(`護 ${(this.sim.ward / 1000).toFixed(1)}`).setBackgroundColor('#bfe8ff');
      t.setPosition(8 + i * 62, 36).setVisible(true);
    });
  }

  // ---- trap drawing (tiles are always visible; the warn phase is a clear red telegraph before damage)
  private drawTraps(): void {
    const g = this.trapGfx.clear(), T = this.sim.tuning.traps, now = this.time.now;
    // M2.11: ink art tiles underneath (SpritePool, depth 1.9); the telegraphs (red warn flash, vent radius, arrow lane) stay vector
    // overlays on top so they read the same as before
    const ts = this.artOn && this.manifest.entities['trap:blade'] ? this.trapSprites : null;
    const tf = (k: string) => this.manifest.entities[`trap:${k}`]?.layers?.[0]?.file ?? '';
    ts?.begin();
    const sg = this.trapSkinGfx.clear();
    for (const tr of this.sim.floorTraps) {
      const x0 = tr.x - 16, y0 = tr.y - 16;
      if ((tr.size ?? 1) > 1) { this.drawBigTrapBlock(g, sg, ts, tf, tr, now); continue; }   // every floor trap is 2x2 (2026-12-26)
      drawTrapSkin(sg, tr.skin, tr.x, tr.y, tr.phase, now);
      if (tr.kind === 'blade') {
        const k = tr.phase === 'warn' ? Math.min(1, tr.t / T.blade.warnMs) : 0, act = tr.phase === 'active';
        if (ts) {
          ts.put(act ? tf('blade_up') : tf('blade'), tr.x, tr.y, 30);
          if (tr.phase === 'warn') g.fillStyle(0xff3a2a, (0.2 + 0.35 * k) * (Math.floor(tr.t / (130 - 70 * k)) % 2 ? 0.7 : 1)).fillRect(x0 + 2, y0 + 2, 28, 28);
          if (act) g.fillStyle(0xff3a2a, 0.22).fillRect(x0 + 2, y0 + 2, 28, 28);
          if (act || tr.phase === 'warn') g.lineStyle(2, 0xff5a4a, 1).strokeRect(x0 + 2, y0 + 2, 28, 28);
          if (tr.phase === 'warn') {
            const hh = 3 + 5 * k;   // blades rising through the slots = the tell
            for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const cx = x0 + 9 + i * 7, cy = y0 + 9 + j * 7; g.fillStyle(0xd8e4f0, 1).fillTriangle(cx - 2.5, cy + 3, cx + 2.5, cy + 3, cx, cy + 3 - hh); }
          }
          continue;
        }
        g.fillStyle(0x261c30, 1).fillRect(x0 + 2, y0 + 2, 28, 28);
        if (tr.phase === 'warn') g.fillStyle(0xff3a2a, (0.2 + 0.35 * k) * (Math.floor(tr.t / (130 - 70 * k)) % 2 ? 0.7 : 1)).fillRect(x0 + 2, y0 + 2, 28, 28);
        if (act) g.fillStyle(0xff3a2a, 0.3).fillRect(x0 + 2, y0 + 2, 28, 28);
        g.lineStyle(act || tr.phase === 'warn' ? 2 : 1, act || tr.phase === 'warn' ? 0xff5a4a : 0x6a5a7a, 1).strokeRect(x0 + 2, y0 + 2, 28, 28);
        const hh = act ? 11 : tr.phase === 'warn' ? 3 + 5 * k : 0;
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
          const cx = x0 + 6 + i * 10, cy = y0 + 6 + j * 10;
          if (hh <= 0) { g.fillStyle(0x0c0814, 1).fillRect(cx - 3, cy - 1, 6, 2); continue; }
          g.fillStyle(act ? 0xe8f2ff : 0xb8a8c8, 1).fillTriangle(cx - 4, cy + 4, cx + 4, cy + 4, cx, cy + 4 - hh);
        }
      } else if (tr.kind === 'pool') {
        const poison = tr.toxic, rip = (now / 900) % 1;
        if (ts) ts.put(tf('pool'), tr.x, tr.y, 36);
        g.fillStyle(poison ? 0x1c4a1a : 0x16286a, ts ? 0.5 : 0.9).fillEllipse(tr.x, tr.y, 30, 26);
        g.lineStyle(2, poison ? 0x7ad33a : 0x3a8cff, 0.85).strokeEllipse(tr.x, tr.y, 30, 26);
        g.lineStyle(1, poison ? 0xc8ff9a : 0x9fc8ff, 0.5 * (1 - rip)).strokeEllipse(tr.x, tr.y, 10 + 18 * rip, 8 + 15 * rip);
      } else if (tr.kind === 'vent') {
        const R = T.vent.radiusPx, k = tr.phase === 'warn' ? Math.min(1, tr.t / T.vent.warnMs) : 0, act = tr.phase === 'active';
        if (ts) ts.put(tf('vent'), tr.x, tr.y, 28);
        else {
          g.fillStyle(0x2a1a1a, 1).fillCircle(tr.x, tr.y, 12);
          g.lineStyle(2, 0x6a3a2a, 1).strokeCircle(tr.x, tr.y, 12);
          g.lineStyle(2, 0x1a0c0c, 1).lineBetween(tr.x - 8, tr.y, tr.x + 8, tr.y).lineBetween(tr.x, tr.y - 8, tr.x, tr.y + 8);
        }
        if (tr.phase === 'warn') {
          g.fillStyle(0xff6a2a, 0.12 + 0.28 * k).fillCircle(tr.x, tr.y, R * k);
          for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2; g.fillStyle(0xff5a3a, 0.5 + 0.4 * k).fillCircle(tr.x + Math.cos(a) * R, tr.y + Math.sin(a) * R, 1.6); }
          g.fillStyle(0xffb04a, 0.5 + 0.5 * k).fillCircle(tr.x, tr.y, 5 + 4 * k);
        } else if (act) {
          g.fillStyle(0xff6a1a, 0.55).fillCircle(tr.x, tr.y, R);
          g.lineStyle(2, 0xffd34a, 0.9).strokeCircle(tr.x, tr.y, R);
          for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + now / 300, rr = R * 0.55, fl = 12 + 10 * Math.abs(Math.sin(now / 60 + i)); g.fillStyle(i % 2 ? 0xffd34a : 0xff8a1a, 0.95).fillTriangle(tr.x + Math.cos(a) * rr - 5, tr.y + Math.sin(a) * rr, tr.x + Math.cos(a) * rr + 5, tr.y + Math.sin(a) * rr, tr.x + Math.cos(a) * rr, tr.y + Math.sin(a) * rr - fl); }
        }
      } else if (tr.kind === 'plate') {
        const k = tr.phase === 'warn' ? Math.min(1, tr.t / T.plate.warnMs) : 0, lit = tr.phase === 'warn' || tr.phase === 'active';
        if (tr.lane) {
          const ln = tr.lane;
          g.fillStyle(0xff3a2a, lit ? (0.3 + 0.35 * k) * (tr.phase === 'warn' && Math.floor(tr.t / 90) % 2 ? 0.7 : 1) : 0.09).fillRect(Math.min(ln.x0, ln.x1), ln.y0 - 7, Math.abs(ln.x1 - ln.x0), 14);
          if (lit) g.lineStyle(1, 0xff7a5a, 0.9).lineBetween(Math.min(ln.x0, ln.x1), ln.y0 - 7, Math.max(ln.x0, ln.x1), ln.y0 - 7).lineBetween(Math.min(ln.x0, ln.x1), ln.y0 + 7, Math.max(ln.x0, ln.x1), ln.y0 + 7);
          const lim = ts?.put(tf('launcher'), ln.x0, ln.y0, 16, 1, ln.dir > 0 ? -90 : 90);
          if (lim) { if (lit) lim.setTint(0xff8a6a); }
          else {
            g.fillStyle(lit ? 0xff5a3a : 0x6a3a3a, 1).fillRect(ln.dir > 0 ? ln.x0 - 4 : ln.x0 - 4, ln.y0 - 6, 8, 12);
            g.fillStyle(0x14101c, 1).fillCircle(ln.x0 + (ln.dir > 0 ? -1 : 3), ln.y0, 3);
          }
        }
        if (ts) {
          const im = ts.put(tf('plate'), tr.x, tr.y, 26, tr.phase === 'rest' ? 0.6 : 1, (tr.lane?.dir ?? 1) > 0 ? 90 : -90);
          if (im && lit) im.setTint(0xffa070);
          if (lit) g.lineStyle(2, 0xff5a4a, 1).strokeRect(x0 + 3, y0 + 3, 26, 26);
          continue;
        }
        g.fillStyle(tr.phase === 'rest' ? 0x3a3040 : lit ? 0xa8603a : 0x5a5060, 1).fillRect(x0 + 5, y0 + 5, 22, 22);
        g.lineStyle(2, lit ? 0xff5a4a : 0xb89a5a, 1).strokeRect(x0 + 5, y0 + 5, 22, 22);
        const dir = tr.lane?.dir ?? 1;
        g.fillStyle(lit ? 0xffd0a0 : 0xb89a5a, 0.9).fillTriangle(tr.x - dir * 6, tr.y - 6, tr.x - dir * 6, tr.y + 6, tr.x + dir * 6, tr.y);
      }
    }
    ts?.end();
    for (const a of this.sim.arrows) {
      const dir = Math.sign(a.vx) || 1;
      g.lineStyle(3, 0xffd0a0, 1).lineBetween(a.x - dir * 22, a.y, a.x, a.y);
      g.fillStyle(0xf4efe2, 1).fillTriangle(a.x, a.y - 5, a.x, a.y + 5, a.x + dir * 9, a.y);
      g.lineStyle(1, PC.pageShade, 0.9).lineBetween(a.x - dir * 1, a.y, a.x + dir * 7, a.y);
      g.fillStyle(0xff5a3a, 1).fillTriangle(a.x - dir * 22, a.y - 4, a.x - dir * 22, a.y + 4, a.x - dir * 17, a.y);
    }
  }

  /** 2x2 (4-tile) floor trap: papercraft mount + details over the whole block (skin layer, below the telegraphs), then the
   *  red warn / active telegraph covering exactly the 2x2 footprint. The wall shooter of a plate stays a small wall prop. */
  private drawBigTrapBlock(g: Phaser.GameObjects.Graphics, sg: Phaser.GameObjects.Graphics, ts: SpritePool | null, tf: (k: string) => string, tr: { kind: string; skin: string; toxic: boolean; size: number; c: number; r: number; x: number; y: number; phase: string; t: number; lane: { x0: number; y0: number; x1: number; y1: number } | null }, now: number): void {
    const T = this.sim.tuning.traps, side = TILE * (tr.size ?? 1), bx = tr.c * TILE, by = tr.r * TILE;
    // ink-art tile under each of the 4 tiles (sprite pool, below the papercraft mount and telegraphs), as for 1-tile traps before
    if (ts && tr.kind !== 'plate') { const f = tf(tr.kind === 'blade' && tr.phase === 'active' ? 'blade_up' : tr.kind); for (let dr = 0; dr < tr.size; dr++) for (let dc = 0; dc < tr.size; dc++) ts.put(f, (tr.c + dc + 0.5) * TILE, (tr.r + dr + 0.5) * TILE, 30); }
    else if (ts) for (let dr = 0; dr < tr.size; dr++) for (let dc = 0; dc < tr.size; dc++) ts.put(tf('plate'), (tr.c + dc + 0.5) * TILE, (tr.r + dr + 0.5) * TILE, 26, tr.phase === 'rest' ? 0.6 : 1, (tr.lane && tr.lane.x1 < tr.lane.x0 ? -1 : 1) > 0 ? 90 : -90);
    if (tr.kind === 'pool' && tr.skin === 'shallow-ink' && !tr.toxic) drawBigShallowPool(g, bx, by, side, now);
    else drawBigTrap(sg, tr.kind, tr.skin, tr.toxic, bx, by, side, tr.phase, now, tr.lane && tr.lane.x1 < tr.lane.x0 ? -1 : 1);
    const warn = tr.phase === 'warn', act = tr.phase === 'active';
    if (tr.kind === 'blade') {
      const k = warn ? Math.min(1, tr.t / T.blade.warnMs) : 0;
      if (warn) g.fillStyle(0xff3a2a, (0.2 + 0.35 * k) * (Math.floor(tr.t / (130 - 70 * k)) % 2 ? 0.7 : 1)).fillRect(bx + 3, by + 3, side - 6, side - 6);
      if (act) g.fillStyle(0xff3a2a, 0.26).fillRect(bx + 3, by + 3, side - 6, side - 6);
      if (act || warn) g.lineStyle(2.5, 0xff5a4a, 1).strokeRect(bx + 3, by + 3, side - 6, side - 6);
      const hh = act ? 13 : warn ? 4 + 6 * k : 0;
      if (hh > 0) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
        const cx = bx + 12 + (i * (side - 24)) / 3, cy = by + 13 + (j * (side - 26)) / 3;
        g.fillStyle(0x07040a, 0.25).fillTriangle(cx - 3, cy + 5, cx + 6, cy + 6.5, cx + 2, cy + 5 - hh);   // small lower-right paper shadow
        g.fillStyle(act ? 0xe8f2ff : 0xd8ccb4, 1).fillTriangle(cx - 5, cy + 5, cx + 5, cy + 5, cx, cy + 5 - hh);
        g.fillStyle(0xf4efe2, 0.9).fillTriangle(cx - 5, cy + 5, cx - 1.5, cy + 5, cx, cy + 5 - hh);
      }
    } else if (tr.kind === 'vent') {
      const k = warn ? Math.min(1, tr.t / T.vent.warnMs) : 0;
      if (warn) {
        g.fillStyle(0xff6a2a, 0.12 + 0.28 * k).fillRect(bx + 3, by + 3, (side - 6) * k, side - 6);
        g.lineStyle(2.5, 0xff5a3a, 0.6 + 0.4 * k).strokeRect(bx + 3, by + 3, side - 6, side - 6);
        g.fillStyle(0xffb04a, 0.5 + 0.5 * k).fillCircle(tr.x, tr.y, 6 + 5 * k);
      } else if (act) {
        g.fillStyle(0xff6a1a, 0.5).fillRect(bx + 3, by + 3, side - 6, side - 6);
        g.lineStyle(2.5, 0xffd34a, 0.95).strokeRect(bx + 3, by + 3, side - 6, side - 6);
        for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
          const fx = bx + 14 + i * ((side - 28) / 3), fy = by + 24 + j * 22, fl = 14 + 10 * Math.abs(Math.sin(now / 60 + i + j * 1.7));
          g.fillStyle((i + j) % 2 ? 0xffd34a : 0xff8a1a, 0.95).fillTriangle(fx - 6, fy, fx + 6, fy, fx, fy - fl);
        }
      }
    } else if (tr.kind === 'plate') {
      const k = warn ? Math.min(1, tr.t / T.plate.warnMs) : 0, lit = warn || act;
      if (tr.lane) {
        const ln = tr.lane;
        g.fillStyle(0xff3a2a, lit ? (0.3 + 0.35 * k) * (warn && Math.floor(tr.t / 90) % 2 ? 0.7 : 1) : 0.09).fillRect(Math.min(ln.x0, ln.x1), ln.y0 - 7, Math.abs(ln.x1 - ln.x0), 14);
        if (lit) g.lineStyle(1, 0xff7a5a, 0.9).lineBetween(Math.min(ln.x0, ln.x1), ln.y0 - 7, Math.max(ln.x0, ln.x1), ln.y0 - 7).lineBetween(Math.min(ln.x0, ln.x1), ln.y0 + 7, Math.max(ln.x0, ln.x1), ln.y0 + 7);
        const lim = ts?.put(tf('launcher'), ln.x0, ln.y0, 16, 1, ln.x1 >= ln.x0 ? -90 : 90);
        if (lim) { if (lit) lim.setTint(0xff8a6a); }
        else {
          g.fillStyle(lit ? 0xff5a3a : 0x6a3a3a, 1).fillRect(ln.x0 - 4, ln.y0 - 6, 8, 12);
          g.fillStyle(0x14101c, 1).fillCircle(ln.x0 + (ln.x1 >= ln.x0 ? -1 : 3), ln.y0, 3);
        }
      }
      if (lit) g.lineStyle(2.5, 0xff5a4a, 1).strokeRect(bx + 4, by + 4, side - 8, side - 8);
    }
  }

  /** Squash readout of an enemy's 2D view (1 / 0 with the null renderer). */
  private enemyViewInfo(e: Enemy): Record<string, unknown> | null {
    const v = this.views.get(e.id);
    return v ? (v.info() as Record<string, unknown>) : null;
  }

  private enemySpring(e: Enemy): { sy: number; spring: number } {
    const v = this.views.get(e.id) as EnemyView2D | undefined;
    if (!v || !('sq' in v)) return { sy: 1, spring: 0 };
    return { sy: v.sq.sy(this.sim.tuning.feel.squash, this.time.now, e.id * 1.7, e.st === 'act'), spring: v.sq.s };
  }

  private publish(ready: boolean): void {
    const pv = this.renderer2d?.player ?? null;
    if (this.sim.quiet) return;
    const e0 = this.sim.enemies[0];
    const dungeon = this.sim.mode === 'dungeon' && this.sim.layout;
    window.__GAME_STATE__ = {
      ready: ready || (window.__GAME_STATE__?.ready ?? false),
      mode: this.sim.mode,
      frame: this.frameCount,
      simSteps: this.sim.simSteps,
      fps: this.game.loop.actualFps,
      time: performance.now(),
      player: {
        x: this.sim.px, y: this.sim.py, vx: this.sim.vx, vy: this.sim.vy, hp: this.sim.hp, maxHp: this.sim.maxHp(),
        state: this.sim.state, invulnerable: this.sim.isInvulnerable(), dead: this.sim.dead, stunLeftMs: this.sim.stunLeft, facing: { ...this.sim.facing },
        status: this.sim.pst.list.map((s) => ({ id: s.id, leftMs: s.left, stacks: s.stacks })), wardMs: this.sim.ward, stunImmuneMs: this.sim.stunImmune, speedMult: this.sim.slowMult(),
      },
      dodge: { elapsedMs: this.sim.dodgeT, cooldownLeftMs: this.sim.cooldownLeft, inIFrameWindow: this.sim.inIFrameWindow() },
      attack: { activeMs: this.sim.attackActive, cooldownLeftMs: this.sim.attackCd, swings: this.sim.swings, hits: this.sim.attackHits },
      aim: {
        angleRad: Math.atan2(this.sim.aim.y, this.sim.aim.x), angleDeg: Phaser.Math.RadToDeg(Math.atan2(this.sim.aim.y, this.sim.aim.x)),
        source: this.sim.mouseSeen ? 'mouse' : 'movement', cursorWorld: this.sim.cursorWorld ? { ...this.sim.cursorWorld } : null,
        mouseDown: this.sim.mouseDown, contextMenuPrevented: this.contextMenuPrevented,
      },
      dodgeDir: { ...this.sim.dodgeDir },
      enemy: e0 ? { x: e0.x, y: e0.y, chase: this.sim.enemyChase, backoffLeftMs: e0.backoffLeft } : { x: -1, y: -1, chase: this.sim.enemyChase, backoffLeftMs: 0 },
      enemies: this.sim.enemies.map((e) => ({
        id: e.id, type: e.type, behavior: e.def.behavior, moveId: e.def.moveId ?? null, floor: e.def.floor ?? null, zhName: e.def.zhName ?? e.def.label, x: e.x, y: e.y, hp: e.hp, maxHp: e.maxHp, active: e.spawnLeft <= 0,
        state: e.windupLeft > 0 ? 'wind' : e.st, tele: e.tele ? { kind: e.tele.kind, k: e.tele.k, total: e.tele.total, flash: this.teleFlash(e.tele) } : null, phase2: e.phase2,
        intent: this.intentOf(e), ...this.enemySpring(e), size: e.def.size, view: this.enemyViewInfo(e), bossAdd: !!e.bossAdd,
      })),
      hero: {
        loaded: !!pv?.hero, active: this.heroActive, configured: this.sim.tuning.hero.sprite, override: this.heroOverride, flip: pv?.flip ?? 1,
        size: pv?.hero ? { w: pv.hero.info.w, h: pv.hero.info.h } : null, pose: pv?.hero ? { ...pv.hero.info } : null,
        hitbox: { w: this.sim.tuning.player.size, h: this.sim.tuning.player.size }, hitboxMarkerVisible: !!pv?.rect.visible,
        textures: ['body', 'head', 'weapon'].map((k) => { const t = this.textures.exists(`hero-${k}`) ? this.textures.get(`hero-${k}`).getSourceImage() : null; return t ? { k, w: t.width, h: t.height } : { k, w: 0, h: 0 }; }),
      },
      feel: {
        pops: this.pops.map((p) => ({ eid: p.eid, style: p.style, text: p.t.text, val: p.val, color: p.color })), popsCreated: this.popsCreated, popsMerged: this.popsMerged,
        playerSy: pv ? pv.sq.sy(this.sim.tuning.feel.squash, this.time.now, 0, this.sim.state === 'move' || this.sim.state === 'dodge') : 1, playerSpring: pv?.sq.s ?? 0,
        boss: this.bossInfo(),
      },
      hud: this.hudBounds(),
      wheel: { sel: this.wheelSel, popDepth: this.wheelPop?.depth ?? null, entries: this.wheelEntries(), steps: this.wheelSteps, pop: this.wheelPop ? (() => { const u = unproj(this.wheelPop.x, this.wheelPop.y); return { x: +u.x.toFixed(1), y: +u.y.toFixed(1) }; })() : null },
      floorTraps: this.sim.floorTraps.map((t) => ({ id: t.id, kind: t.kind, skin: t.skin, skinName: t.skinName, size: t.size, c: t.c, r: t.r, x: t.x, y: t.y, phase: t.phase, t: t.t, toxic: t.toxic, lane: t.lane ? { x0: t.lane.x0, y0: t.lane.y0, x1: t.lane.x1, y1: t.lane.y1 } : null })),
      arrows: this.sim.arrows.map((a) => ({ x: a.x, y: a.y })),
      weaponFx: {
        puddles: this.sim.puddles.map((p) => ({ x: p.x, y: p.y, r: p.r, leftMs: p.left, status: p.def.status })), lobs: this.sim.lobs.map((l) => ({ x: l.x1, y: l.y1, k: l.t / l.total })),
        booms: this.sim.booms.map((b) => ({ x: b.x, y: b.y, phase: b.phase })), whirl: { active: !!this.sim.whirl, leftMs: this.sim.whirl?.left ?? 0, books: this.sim.whirlBooks().map((b) => ({ x: b.x, y: b.y })) },
      },
      bolts: this.sim.bolts.length,
      room: { width: COLS * TILE, height: ROWS * TILE, tile: TILE },
      view: { top: TOP, bottom: BOTTOM, ky: KY, sBack: S_BACK, sFront: S_FRONT, playerScreen: proj(this.sim.px, this.sim.py), tome: { ...this.tomeFx },
        vfx: { weaponWhite: this.weaponFx.white, weaponColors: JSON.parse(JSON.stringify(this.weaponFx.colors)) as Record<string, number[]>, peakSlashFill: this.weaponFx.peakSlashFill,
          paperScraps: { ...this.paperScrapFx, colors: [...this.paperScrapFx.colors] },
          choiceUi: { open: this.sim.choice.open, selected: this.sim.choice.open ? this.choiceSel : -1, confirmEnabled: this.sim.choice.open && this.choiceSel >= 0, confirmLabel: this.choiceConfirmBtn?.label.text ?? '', confirmRect: { ...this.choiceConfirmRect }, grace: this.sim.choice.open && this.choiceInGrace(), ignoredInputs: this.choiceIgnoredInputs, cardRects: this.choiceCards.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h })), badges: this.choiceCards.map((c) => !!c.badge?.visible) },
          enemyHitTints: this.sim.enemies.map((e) => (this.enemyViewInfo(e)?.tint as number | undefined) ?? -1) } },
      floorTheme: floorTheme(this.sim.mode, this.sim.floor).key,
      decor: { lights: this.decorLights.length, ambient: this.ambient?.count ?? 0, pieces: this.pieceImgs.map((im) => ({ ...(im.getData('simBounds') as { x: number; y: number; w: number; h: number }) })), floorTex: !!this.floorTex, tall: this.fadePieces.length, tallFade: this.fadePieces.map((im) => +im.alpha.toFixed(2)), tallDepth: this.fadePieces.every((im) => im.depth > 5 && im.depth < 6), piecesOnWallsOnly: this.pieceImgs.every((im) => { const sb = im.getData('simBounds') as { x: number; y: number; w: number; h: number }; const b = { x: sb.x, y: sb.y, right: sb.x + sb.w, bottom: sb.y + sb.h }; const fy = Math.floor((b.bottom - 4) / TILE); for (let y = fy; y <= fy; y++) for (let x = Math.floor((b.x + 4) / TILE); x <= Math.floor((b.right - 4) / TILE); x++) if (this.sim.grid[y]?.[x] !== WALL) return false; return true; }) },
      dungeon: {
        seed: this.sim.seed, floor: this.sim.floor, floorSeed: dungeon ? this.sim.layout.floorSeed : 0, roomId: this.sim.roomId,
        roomType: dungeon ? this.sim.layout.rooms[this.sim.roomId].type : 'test', templateId: this.sim.template?.id ?? '',
        doorsLocked: this.sim.doorsLocked, exitActive: !!dungeon && this.sim.layout.rooms[this.sim.roomId].type === 'exit' && this.sim.cleared.has(this.sim.roomId),
        clearedRooms: [...this.sim.cleared].sort((a, b) => a - b), visitedRooms: [...this.sim.visited].sort((a, b) => a - b), pages: this.sim.pages,
        roomCount: dungeon ? this.sim.layout.rooms.length : 0,
        rooms: dungeon ? this.sim.layout.rooms.map((r) => ({ id: r.id, gx: r.gx, gy: r.gy, type: r.type, templateId: r.templateId, doors: { ...r.doors } })) : [],
        transitions: this.sim.transitions,
      },
      ui: {
        heartsFilled: Math.max(0, this.sim.hp), deathOverlayVisible: this.sim.dead, victoryVisible: this.sim.won, minimapRooms: this.minimapRooms,
        startHintVisible: this.startHintVisible(), startHintClosed: this.startHintClosed, startHintChipVisible: this.startHintChipVisible(),
        startHintCloseRect: { ...this.hintCloseRect }, startHintChipRect: { ...this.hintChipRect }, statusChips: this.statusTexts.filter((t) => t.visible).map((t) => t.text),
        openDoors: this.sim.doorsLocked ? [] : this.sim.roomDoors(), lockedDoors: this.sim.doorsLocked ? this.sim.roomDoors() : [],
        doorHintArrow: this.doorHintArrow,
      },
      paused: this.sim.isPaused(),
      render: {
        mode: this.renderMode, views: this.views?.size ?? 0, viewsCreated: this.views?.created ?? 0, viewsDestroyed: this.views?.destroyed ?? 0,
        projectiles: this.projectiles?.count ?? 0, manifestVersion: this.manifest.version, manifestEntities: Object.keys(this.manifest.entities), simRng: this.sim.rngMode,
        art: this.artOn, artTextures: this.textures.getTextureKeys().filter((k) => k.startsWith('art:')).length,
        trapSprites: this.trapSprites?.count ?? 0, pickupSprites: this.pickupSprites?.count ?? 0,
        hotbarArt: this.hotImg.map((im) => im.visible),
        ghosts: this.views?.ghostCount ?? 0, ghostInfo: this.views?.ghostInfo() ?? [], heroProps: Object.keys(this.manifest.entities.player?.props ?? {}).filter((k) => this.textures.exists(`hero-prop-${k}`)),
      },
      run: { floors: this.sim.runFloors, floor: this.sim.floor, won: this.sim.won, timeMs: this.sim.runMs, kills: this.sim.kills, damageTaken: this.sim.damageTaken, hitsTaken: this.sim.hitsTaken, trapHits: this.sim.trapHits, statusDamage: this.sim.statusDamage, statusApplied: this.sim.statusApplied, enemyStatusApplied: this.sim.enemyStatusApplied },
      stamina: { value: this.sim.stamina, max: this.sim.tuning.stamina.max, exhausted: this.sim.exhausted, flashMs: this.sim.staminaFlash, denied: this.sim.denied, exhaustedMs: this.sim.exhaustedMs, spent: this.sim.staminaSpent, costMult: this.sim.stats.staminaCostMult },
      items: {
        backpack: [...this.sim.bag.counts].map(([id, count]) => ({ id, count })), stacks: this.sim.bag.stacks(), slotsUsed: this.sim.bag.slotsUsed(), slots: this.sim.bag.slots, stackCap: this.sim.bag.cap,
        hotbar: this.sim.hotbar.map((id) => ({ id, count: id ? this.sim.bag.count(id) : 0 })), quick: { hp: this.sim.bag.count('hp'), stamina: this.sim.bag.count('stamina') }, useCooldownMs: this.sim.useCd, uses: this.sim.itemUses, refused: this.sim.itemRefused,
        panelOpen: this.sim.bagOpen, selected: this.sim.bagSel, ground: this.sim.itemDrops.filter((d) => d.roomId === this.sim.roomId).map((d) => ({ x: d.x, y: d.y, itemId: d.itemId })),
        hud: { slotsVisible: this.hotBg.filter((b) => b.visible).length, staminaBarVisible: this.stBg.visible, staminaFrac: this.stFill.width / 120 },
      },
      secondary: {
        name: this.sim.secDef().name, kind: this.sim.secKind(), state: this.sim.sec.state, cooldownLeftMs: this.sim.secCd,
        chargeFrac: this.sim.sec.state === 'charge' ? Math.min(1, this.sim.sec.t / (this.sim.secDef().chargeMs ?? 700)) : 0, uses: this.sim.secUses,
      },
      weapon: {
        id: this.sim.weaponId, name: this.sim.weaponName(this.sim.weaponId), kind: this.sim.weaponId === 'practice' ? 'melee' : this.sim.tuning.weapons[this.sim.weaponId].kind, comboStep: this.sim.comboStep,
        swing: { ...this.sim.curSwing }, playerBolts: this.sim.playerBolts.map((b) => ({ x: b.x, y: b.y, dist: b.dist })),
      },
      cards: {
        owned: [...this.sim.owned].map(([id, count]) => ({ id, count })), synergies: [...this.sim.stats.synergies], stats: { ...this.sim.stats, synergies: [...this.sim.stats.synergies] },
        choice: { open: this.sim.choice.open, source: this.sim.choice.source, offers: [...this.sim.choice.offers], history: this.sim.choiceHistory.map((h) => ({ ...h, offers: [...h.offers] })) },
        drops: this.sim.drops.filter((d) => d.roomId === this.sim.roomId).map((d) => ({ x: d.x, y: d.y, cardId: d.cardId })),
        pickup: this.sim.pickupOffer ? { cardId: this.sim.pickupOffer.cardId, full: this.sim.binderFull(), duplicate: this.sim.pickupBlockedDuplicate(), binder: this.sim.binderEntries(), rects: this.pickupRects.map((r) => ({ ...r })) } : null,
        ignoredDrops: this.sim.drops.filter((d) => this.sim.ignoredDrops.has(d)).length,
        groundWeapons: this.sim.groundWeapons.filter((w) => w.roomId === this.sim.roomId).map((w) => ({ x: w.x, y: w.y, weapon: w.weapon })),
        pedestals: this.sim.pedestalsHere(),
        tabOpen: this.sim.tabOpen, codexOpen: this.sim.codexOpen,
        binder: { count: this.sim.binderCount(), max: this.sim.binderMax(), refused: this.sim.binderRefused, hot: this.sim.cardHot.map((id) => (id ? { id, uses: this.sim.cardUses.get(id) ?? 0 } : null)), used: this.sim.cardsUsed },
        pocket: { owned: [...this.sim.pocket.owned], carry: carriedCards(this.sim.pocket, this.sim.tuning.cards.carryMax ?? 3), carriedThisRun: [...this.sim.carriedThisRun], open: this.sim.pocketOpen },
        codex: { collected: CARDS.filter((c) => this.sim.codex.has(c.id)).map((c) => c.id), total: CARDS.length, shown: this.sim.codexOpen ? CARDS.map((c) => (this.sim.codex.has(c.id) ? c.name : '？？？')) : [], page: this.codexPage, weapons: { collected: WEAPON_IDS.filter((w) => this.sim.weaponsSeen.has(w)), total: WEAPON_IDS.length } },
        gold: this.sim.gold, kills: this.sim.kills, shield: this.sim.shield, dodgeCharges: this.sim.dodgeCharges, maxDodgeCharges: this.sim.stats.dodgeCharges,
        traps: this.sim.traps.map((t) => ({ x: t.x, y: t.y, r: t.r, leftMs: t.left })),
      },
      status: this.sim.enemies.map((e) => ({ id: e.id, burnMs: e.fx.left('burn'), soakMs: e.fx.left('slow'), list: e.fx.list.map((s) => ({ id: s.id, leftMs: s.left, stacks: s.stacks })) })),
      tuning: this.sim.tuning,
      expansion: this.expansionInfo(),
    };
  }


  // ================================================================== M3 4.5 expansion UI
  private openEdicts(): void {
    if (this.sim.choice.open || this.sim.dead || this.sim.won) return;
    this.togglePanel(null);
    this.sim.edictOpen = true;
    this.sim.mouseDown = false; this.sim.attackBuffer = 0;
    this.buildEdictPanel();
  }

  private closeExpansionPanels(): void {
    const wasEdict = this.sim.edictOpen;
    this.sim.edictOpen = false; this.sim.eventOpen = null;
    this.panelUi?.destroy(); this.panelUi = null;
    this.edictRects = []; this.eventRects = [];
    // changing clauses in the floor-1 start room restarts so they apply right away (same rule as the 指定口袋 carry)
    if (wasEdict && this.edictDirty && this.canApplyCarryNow()) { this.edictDirty = false; this.sim.restart(); }
  }

  private changeEdict(i: number, dir: number): void {
    if (!this.sim.edictsUnlocked() || !this.sim.inStartRoom()) return;
    const lv = [...this.sim.edictSel];
    lv[i] = Math.max(0, Math.min(EDICTS[i].max, (lv[i] ?? 0) + dir));
    if (lv[i] === this.sim.edictSel[i]) return;
    this.sim.edictSel = lv;
    this.sim.meta.edicts = [...lv];
    saveMeta(this.sim.meta);
    this.edictDirty = true;
    this.buildEdictPanel();
  }

  private buildEdictPanel(): void {
    this.panelUi?.destroy();
    const items: Phaser.GameObjects.GameObject[] = [];
    this.edictRects = [];
    const unlocked = this.sim.edictsUnlocked();
    const sel = clampEdicts(this.sim.edictSel);
    const ink = inkOf(sel);
    // paper sheet
    items.push(this.add.rectangle(400, 240, 770, 456, UI.page, 0.98).setStrokeStyle(2, UI.ink, 0));
    items.push(this.add.rectangle(400, 240, 754, 440, 0x000000, 0).setStrokeStyle(1, 0xb8a67e));
    const edRib = this.add.graphics(); paperRibbon(edRib, 400, 30, 250, 30, UI.indigo); items.push(edRib);
    items.push(this.add.text(400, 30, '借閱櫃台 · 禁書令', { fontFamily: FONT, fontSize: '18px', color: '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5));
    // ink bottle: fill grows with 墨度
    const bg = this.add.graphics();
    bg.fillStyle(0xf8f2e2, 1).fillRoundedRect(44, 20, 30, 40, 6);
    bg.lineStyle(2, 0x5a4a3a, 1).strokeRoundedRect(44, 20, 30, 40, 6);
    bg.fillStyle(0x3a2a1a, 1).fillRect(53, 13, 12, 8);
    const fh = 32 * Math.min(1, ink / 36);
    bg.fillStyle(0x1d2a4a, 0.92).fillRect(47, 57 - fh, 24, fh);
    items.push(bg);
    items.push(this.add.text(84, 40, `墨度 ${ink} / ${EDICT_MAX_INK}`, { fontFamily: FONT, fontSize: '18px', color: '#1d2a4a', fontStyle: 'bold' }).setOrigin(0, 0.5));
    items.push(this.add.text(756, 32, `最高墨度通關 ${this.sim.meta.bestInk}`, { fontFamily: FONT, fontSize: '13px', color: '#5a4a3a' }).setOrigin(1, 0.5));
    const badges = PAPER_REWARDS.filter((b) => this.sim.meta.badges.includes(b.id)).map((b) => b.name);
    items.push(this.add.text(756, 50, badges.length ? `外觀：${badges.join('、')}` : '獎勵只有隱藏內容與外觀，不加戰鬥數值', { fontFamily: FONT, fontSize: '11px', color: '#6a5a48' }).setOrigin(1, 0.5));
    if (!unlocked) {
      items.push(this.add.text(400, 230, '禁書令尚未開放。\n第一次通關後，就能在借閱櫃台挑選條款。', { fontFamily: FONT, fontSize: '18px', color: '#5a4a3a', align: 'center', lineSpacing: 8 }).setOrigin(0.5));
    } else {
      const canEdit = this.sim.inStartRoom();
      EDICTS.forEach((ed, i) => {
        const col = i < 8 ? 0 : 1, row = i < 8 ? i : i - 8;
        const x = 26 + col * 378, y = 66 + row * 42;
        const lv = sel[i];
        items.push(this.add.rectangle(x + 184, y + 19, 368, 38, lv > 0 ? 0xf8f0d8 : 0xf6efdc, 1).setStrokeStyle(lv > 0 ? 2 : 1, lv > 0 ? 0x8a6a3a : 0xc8b890));
        items.push(this.add.text(x + 8, y + 3, `${i + 1}. ${ed.name}`, { fontFamily: FONT, fontSize: '13px', color: '#2a2018', fontStyle: 'bold' }));
        items.push(this.add.text(x + 8, y + 20, lv > 0 ? ed.desc[lv - 1] : ed.desc[0], { fontFamily: FONT, fontSize: '10px', color: lv > 0 ? '#3a4a7a' : '#8a7a66' }));
        // level pips
        for (let k = 0; k < ed.max; k++) items.push(this.add.rectangle(x + 236 + k * 11, y + 11, 8, 8, k < lv ? 0x1d2a4a : 0xd8ccb0).setStrokeStyle(1, 0x6a5a48));
        items.push(this.add.text(x + 212, y + 10, '◀', { fontFamily: FONT, fontSize: '15px', color: canEdit && lv > 0 ? '#3a2a1a' : '#b8a890' }).setOrigin(0.5));
        items.push(this.add.text(x + 282, y + 10, '▶', { fontFamily: FONT, fontSize: '15px', color: canEdit && lv < ed.max ? '#3a2a1a' : '#b8a890' }).setOrigin(0.5));
        items.push(this.add.text(x + 360, y + 27, `${lv * ed.ink} 墨度`, { fontFamily: FONT, fontSize: '10px', color: '#5a4a3a' }).setOrigin(1, 0.5));
        this.edictRects.push({ i, dir: -1, x: x + 200, y: y - 1, w: 24, h: 24 }, { i, dir: 1, x: x + 270, y: y - 1, w: 24, h: 24 });
      });
      const note = this.sim.inStartRoom() ? '◀ ▶ 調整等級；關閉後在起點房間立即套用' : '只能在第 1 層起點房間更改條款';
      items.push(this.add.text(400, 412, note, { fontFamily: FONT, fontSize: '12px', color: '#5a4a3a' }).setOrigin(0.5));
    }
    const ms = CONTENT_MILESTONES.filter((m) => this.sim.meta.bestInk >= m.ink).map((m) => m.name);
    items.push(this.add.text(400, 432, `${ms.length ? `已解鎖內容：${ms.join('、')}    ` : ''}P / G / Esc 關閉`, { fontFamily: FONT, fontSize: '11px', color: '#6a5a48' }).setOrigin(0.5));
    this.panelUi = this.add.container(0, 0, items).setDepth(63);
    dressPaperPanels(this, this.panelUi);
  }

  private edictClick(): void {
    const w = this.sim.cursorWorld; if (!w) return;
    const hit = this.edictRects.find((r) => w.x >= r.x && w.x <= r.x + r.w && w.y >= r.y && w.y <= r.y + r.h);
    if (hit) this.changeEdict(hit.i, hit.dir);
  }

  private buildEventPanel(): void {
    this.panelUi?.destroy();
    const ev = this.sim.eventOpen;
    this.eventRects = [];
    if (!ev) { this.panelUi = null; return; }
    const items: Phaser.GameObjects.GameObject[] = [];
    items.push(this.add.rectangle(400, 240, 560, 330, UI.page, 0.98).setStrokeStyle(2, UI.ink, 0));
    const evRib = this.add.graphics(); paperRibbon(evRib, 400, 104, 280, 32, ev.kind === 'shop' ? UI.teal : UI.indigo); items.push(evRib);
    items.push(this.add.text(400, 104, EVENT_NAME[ev.kind], { fontFamily: FONT, fontSize: '18px', color: '#fbf5e6', fontStyle: 'bold' }).setOrigin(0.5));
    const txt = (x: number, y: number, t: string, size = 13, color = '#3a2a1a') => items.push(this.add.text(x, y, t, { fontFamily: FONT, fontSize: `${size}px`, color }).setOrigin(0.5));
    if (ev.kind === 'shop') {
      txt(400, 132, `用墨錠購買（目前 ${this.sim.gold} 墨錠）`, 13, '#5a4a3a');
      const bought = this.sim.shopBought.get(`${ev.floor}:${ev.roomId}`) ?? new Set<number>();
      this.sim.shopOffers(ev).forEach((o, i) => {
        const x = 150 + i * 125, y = 160;
        const gone = bought.has(i);
        items.push(this.add.rectangle(x + 55, y + 90, 112, 180, 0xf8f2e2, 1).setStrokeStyle(2, 0xb8a67e));
        if (o.kind === 'card') {
          const c = cardById(o.id)!;
          txt(x + 55, y + 30, c.icon, 26);
          items.push(this.add.text(x + 55, y + 70, wrapCjk(c.name, 100, 13), { fontFamily: FONT, fontSize: '13px', color: '#2a2018', fontStyle: 'bold', align: 'center' }).setOrigin(0.5));
          items.push(this.add.text(x + 55, y + 108, wrapCjk(c.desc, 100, 10), { fontFamily: FONT, fontSize: '10px', color: '#5a4a3a', align: 'center' }).setOrigin(0.5));
        } else {
          txt(x + 55, y + 40, o.kind === 'hp' ? '❤' : '✦', 26, o.kind === 'hp' ? '#4a7a4a' : '#4a6a9a');
          txt(x + 55, y + 80, o.kind === 'hp' ? '補血藥水（Q）' : '體力藥水（E）', 12);
        }
        txt(x + 55, y + 158, gone ? '已售出' : `${o.price} 墨錠`, 13, gone ? '#8a7a66' : '#3a4a7a');
        if (!gone) this.eventRects.push({ i, x, y, w: 112, h: 180 });
      });
    } else if (ev.kind === 'exchange') {
      txt(400, 132, '丟掉 1 張一般卡，換 1 張同稀有度的隨機一般卡', 13, '#5a4a3a');
      const list = this.sim.exchangeables();
      if (!list.length) txt(400, 230, '目前沒有可以交換的一般卡', 15, '#8a7a66');
      list.slice(0, 12).forEach((id, i) => {
        const c = cardById(id)!;
        const col = i % 3, row = Math.floor(i / 3);
        const x = 150 + col * 170, y = 152 + row * 52;
        items.push(this.add.rectangle(x + 80, y + 23, 160, 46, 0xf8f2e2, 1).setStrokeStyle(2, RARITY_COLOR[c.rarity]));
        items.push(this.add.text(x + 80, y + 23, `${c.icon} ${c.name}`, { fontFamily: FONT, fontSize: '13px', color: '#2a2018', fontStyle: 'bold' }).setOrigin(0.5));
        this.eventRects.push({ i, id, x, y, w: 160, h: 46 });
      });
    } else if (ev.kind === 'sealed') {
      txt(400, 170, '花 1 點生命打開封印，裡面是一張熱鍵卡。', 15);
      txt(400, 196, this.sim.hp <= 1 ? '生命只剩 1，打不開（不會因此倒下）' : `目前生命 ${this.sim.hp}`, 13, '#5a4a3a');
      const ok = this.sim.hp > 1;
      items.push(this.add.rectangle(400, 270, 180, 44, ok ? 0x3a4a7a : 0x8a8070, 1).setStrokeStyle(2, 0xc9b58a));
      txt(400, 270, '花 1 生命打開', 15, '#f8f2e2');
      if (ok) this.eventRects.push({ i: 0, x: 310, y: 248, w: 180, h: 44 });
    }
    txt(400, 384, 'G / Esc 關閉', 12, '#6a5a48');
    this.panelUi = this.add.container(0, 0, items).setDepth(63);
    dressPaperPanels(this, this.panelUi);
  }

  private eventClick(): void {
    const w = this.sim.cursorWorld; if (!w) return;
    const ev = this.sim.eventOpen; if (!ev) return;
    const hit = this.eventRects.find((r) => w.x >= r.x && w.x <= r.x + r.w && w.y >= r.y && w.y <= r.y + r.h);
    if (!hit) return;
    if (ev.kind === 'shop') this.sim.buyShop(hit.i);
    else if (ev.kind === 'exchange' && hit.id) this.sim.exchangeCard(hit.id);
    else if (ev.kind === 'sealed') this.sim.openSealed();
    if (this.sim.eventOpen) this.buildEventPanel();
  }

  private expansionInfo() {
    const s = this.sim;
    s.eventHere();
    const ev = s.mode === 'dungeon' && s.layout ? s.eventHere() : null;
    return {
      unlocked: s.edictsUnlocked(), clears: s.clearsCount(), meta: { clears: s.meta.clears, bestInk: s.meta.bestInk, bestByWeapon: { ...s.meta.bestByWeapon }, badges: [...s.meta.badges] },
      selected: [...s.edictSel], active: [...s.edicts], ink: s.ink(), selectedInk: inkOf(clampEdicts(s.edictSel)), activeNames: activeEdictNames(s.edicts),
      edictOpen: s.edictOpen, pocketCount: s.pocketCount(), unlocks: s.unlocks(), carryMax: s.carryMax(), binderMax: s.binderMax(),
      counter: s.counterPos(), nearCounter: s.nearCounter(), inStartRoom: s.inStartRoom(),
      events: s.events.map((e) => ({ ...e })),
      eventHere: ev ? { ...ev, cleared: s.cleared.has(s.roomId) } : null, nearEvent: !!s.nearEvent(), eventOpen: s.eventOpen ? s.eventOpen.kind : null,
      shopOffers: s.eventOpen?.kind === 'shop' ? s.shopOffers(s.eventOpen) : [],
      challenge: s.challenge ? { kind: s.challenge.ev.kind, leftMs: Math.max(0, Math.round(s.challenge.left)), wave: s.challenge.ev.wave } : null,
      bossAdds: { pending: s.bossAddPending.map((q) => ({ x: q.x, y: q.y, leftMs: Math.max(0, Math.round(q.left)), totalMs: q.total })), timers: s.bossAddTimers.map((t) => Math.max(0, Math.round(t))), fight: s.bossFight },
      inkPools: s.inkPools.map((p) => ({ x: p.x, y: p.y, r: p.r, warning: p.warn > 0, warnLeftMs: Math.max(0, Math.round(p.warn)), src: p.src })),
      floorMs: Math.round(s.floorMs), tide: { ...s.tide },
      variant: s.mode === 'dungeon' ? s.floorVariant() : 0, rosterB: s.mode === 'dungeon' && s.layout ? s.rosterB() : false, bossOpener2: s.bossOpener2(),
      elites: s.enemies.filter((e) => e.elite).map((e) => ({ id: e.id, type: e.type, affix: e.elite, hp: e.hp, maxHp: e.maxHp })),
      bossRain: s.enemies.find((e) => e.type === 'boss')?.rain?.map((c) => ({ ...c })) ?? null, bossGp: s.enemies.find((e) => e.type === 'boss')?.gp ?? null, armor: s.enemies.filter((e) => e.paperArmor !== undefined).map((e) => ({ id: e.id, armor: e.paperArmor, max: e.paperArmorMax })),
      badgeVisible: !!this.inkBadge?.visible,
    };
  }

  private drawExpansion(): void {
    const s = this.sim;
    const back = this.xBack.clear(), front = this.xFront.clear(), night = this.nightGfx.clear();
    for (const t of this.xLabels) t.destroy();
    this.xLabels = [];
    if (s.mode !== 'dungeon' || !s.layout) { this.inkBadge.setVisible(false); this.promptText.setVisible(false); return; }
    const label = (x: number, y: number, text: string, color = '#f4ecd0', size = 11) => {
      this.xLabels.push(this.add.text(x, y, text, { fontFamily: FONT, fontSize: `${size}px`, color, backgroundColor: '#120c1ccc' }).setOrigin(0.5, 0).setPadding(3, 0, 3, 0).setDepth(18.1).setData('vp', 'label'));
    };
    // floor variant (visual only): subtle motif / tint differences, floor 1 stays the darkest
    const v = s.floorVariant();
    if (v > 0) {
      const tint = v === 1 ? 0x3a4a6a : 0x6a5a3a;
      back.fillStyle(tint, s.floor === 1 ? 0.05 : 0.08).fillRect(TILE, TILE, (COLS - 2) * TILE, (ROWS - 2) * TILE);
      back.lineStyle(1, 0xf3ead2, s.floor === 1 ? 0.035 : 0.06);
      const step = v === 1 ? 64 : 48;
      if (v === 1) for (let x = TILE; x <= (COLS - 1) * TILE; x += step) back.lineBetween(x, TILE, x, (ROWS - 1) * TILE);
      else for (let y = TILE; y <= (ROWS - 1) * TILE; y += step) back.lineBetween(TILE, y, (COLS - 1) * TILE, y);
    }
    // pools, tide, rain circles
    const isNight = s.ev(15) > 0;
    drawInkPools(back, s, isNight);
    drawBossSummons(back, s);
    drawTide(back, s, TILE, COLS, ROWS);
    drawRain(front, s, isNight);
    // 借閱櫃台
    const c = s.counterPos();
    if (c) {
      drawCounter(front, c.x, c.y, s.edictsUnlocked(), s.nearCounter());
      label(c.x, c.y - 52, s.edictsUnlocked() ? '借閱櫃台' : '借閱櫃台（通關後開放）');
    }
    // room event prop
    const ev = s.eventHere();
    if (ev) {
      drawEventProp(front, ev.kind, ev.x, ev.y, ev.used, !!s.nearEvent() && s.cleared.has(s.roomId), this.time.now);
      const st = ev.kind === 'rain' || ev.kind === 'nest' ? (ev.state === 'idle' ? '' : ev.state === 'running' ? '（進行中）' : ev.state === 'done' ? '（完成）' : '（失敗）') : ev.used ? '（已使用）' : '';
      label(ev.x, ev.y + 26, `${EVENT_NAME[ev.kind]}${st}`);
    }
    drawEnemyMarks(front, s, isNight);
    for (const e of s.enemies) if (e.elite) {
      const tx = e.x - e.def.size / 2 - 12, ty = e.y - e.def.size / 2 - 8;
      this.xLabels.push(this.add.text(tx, ty, eliteLabel(e), { fontFamily: FONT, fontSize: '9px', color: '#2a2018', fontStyle: 'bold' }).setOrigin(0.5).setDepth(18.2).setData('vp', 'label'));
    }
    if (isNight) {
      drawNight(night, 800, 480);
      // telegraphs stay bright: white outline over every telegraph
      for (const e of s.enemies) {
        const t = e.tele; if (!t) continue;
        if (t.kind === 'circle') night.lineStyle(2, 0xffffff, 0.95).strokeCircle(t.x, t.y, t.r + 3);
        else for (const a of t.angles) night.lineStyle(Math.max(2, t.w) + 3, 0xffffff, 0.35).lineBetween(e.x, e.y, e.x + Math.cos(a) * t.len, e.y + Math.sin(a) * t.len);
      }
      for (const tr of s.floorTraps) if (tr.phase === 'warn') night.lineStyle(2, 0xffffff, 0.9).strokeRect(tr.c * TILE - 2, tr.r * TILE - 2, TILE * tr.size + 4, TILE * tr.size + 4);
    }
    // prompt
    let prompt = '';
    if (!s.dead && !s.isPaused()) {
      if (c && s.nearCounter()) prompt = 'P：翻開禁書令';
      else if (ev && s.nearEvent()) {
        if (!s.cleared.has(s.roomId)) prompt = '清除房間後可以查看';
        else if ((ev.kind === 'rain' || ev.kind === 'nest') && ev.state === 'idle') prompt = `G：開始「${EVENT_NAME[ev.kind]}」${ev.kind === 'rain' ? '（限時 45 秒）' : '（較難的戰鬥）'}`;
        else if (ev.used || ev.state !== 'idle') prompt = '';
        else prompt = `G：查看「${EVENT_NAME[ev.kind]}」`;
      }
    }
    this.promptText.setVisible(!!prompt);
    if (prompt) this.promptText.setText(prompt).setPosition(s.px, s.py - 30);
    // challenge timer
    if (s.challenge && s.challenge.ev.kind === 'rain') {
      label(400, 40, `落頁之雨  第 ${s.challenge.ev.wave} / 3 波  剩 ${Math.ceil(Math.max(0, s.challenge.left) / 1000)} 秒`, '#f4ecd0', 13);
    } else if (s.ev(13) > 0 && s.tide.phase === 'off') {
      const par = [0, 150000, 170000, 190000, 210000, 240000][Math.min(5, s.floor)] ?? 240000;
      label(400, 40, `閉館倒數 ${Math.max(0, Math.ceil((par - s.floorMs) / 1000))} 秒`, '#e8e0ff', 11);
    }
    // 墨度 badge top-left
    const ink = s.ink();
    this.inkBadge.setVisible(ink > 0);
    // sit below the top-left status chips (y 36, e.g. 疲憊) only while one is shown
    this.inkBadge.setY((!s.dead && (s.pst.list.length > 0 || s.ward > 0)) ? 68 : 56);
    if (ink > 0) {
      const t = `墨度 ${ink}`;
      this.inkBadgeText.setText(t);
      const w = this.inkBadgeText.width + 30;
      const g = this.inkBadge.list[0] as Phaser.GameObjects.Graphics;
      g.clear();
      paperTag(g, 0, -10, w, 20, UI.page);
      g.fillStyle(0xf3ead2, 1).fillRoundedRect(6, -7, 11, 14, 3);
      g.fillStyle(0x1d2a4a, 1).fillRoundedRect(7.5, -3, 8, 9, 2);
    }
    // event panel rebuild when opened
    if (s.eventOpen && !this.panelUi) this.buildEventPanel();
    if (!s.eventOpen && !s.edictOpen && this.panelUi && (this.eventRects.length || this.edictRects.length) && !s.pocketOpen && !s.tabOpen && !s.codexOpen && !s.bagOpen) { this.panelUi.destroy(); this.panelUi = null; this.eventRects = []; this.edictRects = []; }
    if (s.eventOpen && this.eventPanelFor !== s.eventOpen) { this.eventPanelFor = s.eventOpen; this.buildEventPanel(); }
    if (!s.eventOpen) this.eventPanelFor = null;
  }
  private eventPanelFor: unknown = null;

}

/** M3: wrap Chinese UI text by width without splitting ASCII tokens like "+10%" and without starting a line with punctuation. */
export function wrapCjk(text: string, maxPx: number, fontPx: number): string {
  const tokens = text.match(/[A-Za-z0-9+\-.%×/]+|\s+|./gu) ?? [];
  const w = (t: string) => [...t].reduce((a, ch) => a + (/[\u2e80-\uffff]/.test(ch) ? fontPx : fontPx * 0.58), 0);
  const noStart = /^[，。、：；！？）」％%]/;
  const lines: string[] = [];
  let cur = '';
  for (const t of tokens) {
    if (cur && w(cur + t) > maxPx && !noStart.test(t)) { lines.push(cur.trimEnd()); cur = t.trimStart(); }
    else cur += t;
  }
  if (cur) lines.push(cur);
  return lines.join('\n');
}
