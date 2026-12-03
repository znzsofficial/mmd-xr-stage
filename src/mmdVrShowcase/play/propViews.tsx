// Rendering entry points only. The catalogue and HUD never import these components.
import { AstralSaber } from './AstralSaber';
import { LotusFan } from './LotusFan';
import { CordlessWand, FeatherBrush } from './BoutiquePieces';
import { MoonPost } from './MoonPost';
import { EncoreMic } from './encore/EncoreMic';
import { EncoreStation } from './encore/EncoreStation';
import { FerryStation } from './ferry/FerryStation';
import { KiteReel } from './kite/KiteReel';
import {reelOutlet} from './kite/kiteModels';
import { BubbleStream, LiquidSpray, StampAim } from './heldEffects';
import {siliconeOutlet} from './siliconeProfile';
import { BubblePiece, SiliconePiece, StampPiece } from './simplePieces';
import type { ScreenUseToy, Toy } from './propCatalog';
import type { PropView, ScreenPropView } from './propView';
import { EggHandset, EggHandFeedback } from './remote/RemotePieces';
import { constellation } from './festival/Constellation';
import { ribbonPen } from './festival/RibbonPen';
import { lanternPod } from './festival/LanternPod';

export const PROP_VIEWS: Readonly<Record<Toy, PropView> & Record<ScreenUseToy, ScreenPropView>> = {
  kite: { Piece: KiteReel, outlet: reelOutlet },
  encore: { Piece: EncoreMic, Station: EncoreStation },
  bubbles: { Piece: BubblePiece, HeldEffect: BubbleStream, Station: FerryStation },
  post: { Piece: StampPiece, HeldEffect: StampAim, Station: MoonPost },
  saber: { Piece: AstralSaber },
  dildo: { Piece: SiliconePiece, HeldEffect: LiquidSpray, outlet: siliconeOutlet },
  wand: { Piece: CordlessWand },
  feather: { Piece: FeatherBrush },
  lotusFan: { Piece: LotusFan },
  remoteEgg: { Piece: EggHandset, HeldEffect: EggHandFeedback },
  constellation,
  ribbonPen,
  lanternPod,
};
