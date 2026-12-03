import {useEffect,useLayoutEffect,useMemo,type ReactElement} from 'react';
import {campusPassageParts,schoolExterior} from '../CampusLayout';
import {ROOM} from '../ClassroomLayout';
import {arcadeParts,distantLido} from '../LidoLayout';
import {LidoPlates} from '../LidoPlates';
import {Batch} from '../SceneryBatch';
import {SchoolBrickWalk} from '../SchoolBrickWalk';
import {GardenEntrance} from '../clinic/GardenEntrance';
import {BlockFront,lidoTimingView} from '../routes/campusArcade/Street';
import {noPick} from '../sceneryPaint';
import {ParkTrees} from '../terminus/park/ParkTrees';
import {useBakedSurface} from '../useBakedSurface';
import {useCoastalPrint} from '../terminus/coastalPrints';
import lesson from '../class-lesson.webp';
import {CITY_ORIGINS,cityVenues,type CityVenue} from './site';
import {StreetShops} from './StreetShops';
import {buildStreetGround,inReturnView,venueOnStreet,type StreetRoom} from './streetGround';
import {cityStreetTrees} from './streetFurniture';
import {SportsStreetLandmark} from './SportsStreetLandmark';

function SchoolFront({shadows}:{shadows:boolean}){
  const {x,z}=CITY_ORIGINS.classroom,parts=useMemo(()=>schoolExterior().concat(campusPassageParts()),[]);
  const board=useBakedSurface(lesson);
  useLayoutEffect(()=>{if(board){board.offset.set(.001,.502);board.repeat.set(.998,.496);}},[board]);
  return <group name="city:school-front" position={[x,0,z]}>
    <Batch name="city:school-porch-and-lesson-room" parts={parts} casts={shadows}/>
    <SchoolBrickWalk shadows={shadows}/>
    {board&&<mesh position={[-.70,1.97,-ROOM.d/2+.181]} raycast={noPick}>
      <planeGeometry args={[5.8,1.394]}/><meshStandardMaterial map={board} roughness={.94}/></mesh>}
  </group>;
}

function LidoFront({shadows}:{shadows:boolean}){
  const {x,z}=CITY_ORIGINS.pool;
  const parts=useMemo(()=>arcadeParts().concat(lidoTimingView(),distantLido()),[]);
  return <group name="city:lido-front" position={[x,0,z]}>
    <Batch name="city:lido-ticket-pier-and-finish" parts={parts} casts={shadows}/><LidoPlates/>
  </group>;
}

function StreetSurface({room}:{room:StreetRoom}){
  const geometry=useMemo(()=>buildStreetGround(room),[room]),map=useCoastalPrint('paving');
  useEffect(()=>()=>{geometry.earth.dispose();geometry.paving.dispose();},[geometry]);
  return <group name="city:ground" userData={{parkLeafShadeReceiver:true,playerCollision:false}}>
    <mesh name="city:reclaimed-blocks" geometry={geometry.earth} raycast={noPick} receiveShadow>
      <meshStandardMaterial vertexColors roughness={.96}/></mesh>
    <mesh name="city:joined-pavements" geometry={geometry.paving} raycast={noPick} receiveShadow>
      <meshStandardMaterial key={map?'granite':'plain'} map={map} vertexColors roughness={.87} color={map?'white':'#d7cfbc'}/></mesh>
  </group>;
}

/** Station city coordinates outside; the same threshold, signs and opposite
 * shop windows in room-local metres inside. No borrowed room runtime. */
export function CityStreet({shadows,room='seasideTerminus'}:{shadows:boolean;room?:StreetRoom}){
  const outdoors=room==='seasideTerminus',origin=outdoors?{x:0,z:0}:CITY_ORIGINS[room];
  const trees=useMemo(()=>cityStreetTrees.filter(t=>inReturnView(room,t.x,t.z)),[room]);
  const clinic=CITY_ORIGINS.clinic;
  const fronts:Record<CityVenue,ReactElement>={
    clinic:<group key="clinic" name="city:clinic-front" position={[clinic.x,0,clinic.z]}>
      <GardenEntrance includeWard shadows={shadows}/></group>,
    classroom:<SchoolFront key="classroom" shadows={shadows}/>,
    pool:<LidoFront key="pool" shadows={shadows}/>,
    arcadeHall:<BlockFront key="arcadeHall" name="city:arcade-front" origin={CITY_ORIGINS.arcadeHall} shadows={shadows}/>,
  };
  return <group name="city:street" position={[-origin.x,0,-origin.z]} pointerEvents="none">
    <StreetSurface room={room}/><StreetShops room={room} shadows={shadows}/>
    {cityVenues.map(venue=>room!==venue&&venueOnStreet(room,venue)&&fronts[venue])}
    <SportsStreetLandmark room={room} shadows={shadows}/>
    {trees.length>0&&<ParkTrees trees={trees} shadows={shadows}/>}
  </group>;
}
