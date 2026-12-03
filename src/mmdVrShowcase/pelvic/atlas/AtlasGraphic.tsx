import {ActorHudDiagram,ActorScreenDiagram,type DiagramSpec} from '../../observation/ActorDiagram';
import {SECTION_W,SECTION_H} from '../sectionPaint';
import {atlasPainter,sectionPainter,type AtlasActor,type AtlasScope} from './painter';
import {readAtlasView,setAtlasView} from './view';
import type {EggReplay} from '../../bodyState/reproduction/eggReplay';

export const atlasAspect=SECTION_H/SECTION_W;
function atlasSpec(scope:AtlasScope,replay?:EggReplay):DiagramSpec {
  return {
    id:scope,
    meshName:scope==='pelvic'?'pelvic:sagittal-section':`observation:${scope}`,
    classes:'pelvic-section atlas-artboard',width:SECTION_W,height:SECTION_H,
    angle:id=>readAtlasView(id).degrees,turn:(id,degrees)=>setAtlasView(id,{degrees}),
    open:scope==='pelvic'?sectionPainter:(canvas,actor,wake,upload)=>atlasPainter(canvas,actor,scope,wake,upload,replay),
  };
}
export const eggReplayDiagram=(replay:EggReplay)=>atlasSpec('egg',replay);
export const atlasDiagrams={pelvic:atlasSpec('pelvic'),vulva:atlasSpec('vulva'),vagina:atlasSpec('vagina'),uterus:atlasSpec('uterus'),egg:atlasSpec('egg')};
type GraphicProps=AtlasActor&{scope:AtlasScope};
export const AtlasScreenGraphic=({scope,...actor}:GraphicProps)=><ActorScreenDiagram {...actor} spec={atlasDiagrams[scope]}/>;
export const AtlasHudGraphic=({scope,...props}:GraphicProps&{widthM:number})=><ActorHudDiagram {...props} spec={atlasDiagrams[scope]}/>;
