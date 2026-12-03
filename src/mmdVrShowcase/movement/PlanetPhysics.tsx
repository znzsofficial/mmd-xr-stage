import {memo,useLayoutEffect,useMemo,useRef,type RefObject} from 'react';
import {useThree} from '@react-three/fiber';
import {Physics,useRapier} from '@react-three/rapier';
import {useMmdVrStore} from '../mmdVrStore';
import {useBackpack} from '../backpack/store';
import {WALK_SPEED} from '../settings/mmdVrQuality';
import {actorBodies,sameActorBodies,type ActorBody} from './actorBodies';
import type {PlanetDriver} from './planetTravel';
import {createHomeCapsule} from './homeCapsule';
import {addHomeTerrainSolids} from './homeTerrainSolids';
import {createLandingPropSolids} from './planetPropSolids';
type Props={driver:RefObject<PlanetDriver|null>};

// Only mounted for this sphere. Static GLB surfaces must stay hollow; PMX
// occupancies use the same narrow torso proxies as the planar motor.
function ActorSolid({x,z,r,bottom,top}:ActorBody){
  const {rapier,world}=useRapier();
  useLayoutEffect(()=>{
    if(!(top>bottom&&r>0))return;
    const fixed=world.createRigidBody(rapier.RigidBodyDesc.fixed());
    world.createCollider(rapier.ColliderDesc.cylinder((top-bottom)/2,r).setTranslation(x,(top+bottom)/2,z),fixed);
    return ()=>{if(fixed.isValid())world.removeRigidBody(fixed)};
  },[rapier,world,x,z,r,bottom,top]);return null;
}

const LandingSolids=memo(function LandingSolids(){
  const scene=useThree(s=>s.scene),live=useBackpack(s=>s.live);
  const {rapier,world}=useRapier();
  const actors=useMemo(()=>actorBodies(useBackpack.getState().entries,live),[live]);
  const previousActors=useRef<ActorBody[]>([]);
  const props=useMemo(()=>createLandingPropSolids(rapier,world,scene),[rapier,world,scene]);
  useLayoutEffect(()=>props.dispose,[props]);
  useLayoutEffect(()=>{
    props.update(!sameActorBodies(previousActors.current,actors));
    previousActors.current=actors;
  },[props,actors]);
  return <>{actors.map(body=><ActorSolid key={body.id} {...body}/>)}</>;
});

function Walker({driver}:Props){
  const {world,rapier}=useRapier();
  useLayoutEffect(()=>{
    const terrain=addHomeTerrainSolids(rapier,world);
    const d=createHomeCapsule(rapier,world,()=>{const pref=useMmdVrStore.getState().prefs.walkSpeedPref;return WALK_SPEED[pref==='auto'?'normal':pref];});
    driver.current=d;return()=>{if(driver.current===d)driver.current=null;d.dispose();if(terrain.isValid())world.removeRigidBody(terrain);};
  },[driver,rapier,world]);
  return <LandingSolids/>;
}

// Only PlanetMotor's grounded owner advances this world, on its XR clock.
export default function PlanetPhysics(props:Props){return <Physics gravity={[0,0,0]} timeStep="vary" paused interpolate={false}><Walker {...props}/></Physics>}
