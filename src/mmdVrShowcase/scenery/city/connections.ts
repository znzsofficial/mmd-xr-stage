import type {RoomLink} from '../connections';
import {CAMPUS_DOOR,SCHOOL_GATE} from '../CampusLayout';
import {westStreetDoor} from '../arcade/westGallery';
import {GARDEN_DOOR} from '../clinic/clinicApproach';
import {LIDO_ENTRY,LIDO_GATE} from '../LidoLayout';
import {CITY_ORIGINS,cityVenues,type CityVenue} from './site';

type CityDoorway={
  axis:RoomLink['axis']; mid:number; half:number; inGate:number; outGate:number;
  inside:RoomLink['arrival']; outside:RoomLink['arrival'];
};
const doorways:Record<CityVenue,CityDoorway>={
  clinic:{
    axis:'x',mid:GARDEN_DOOR.z,half:GARDEN_DOOR.clear/2,inGate:GARDEN_DOOR.inGate,outGate:GARDEN_DOOR.outGate,
    inside:{key:'cityEnterClinic',eye:[7.99,1.65,2.94],aim:[2.63,1.22,1.69]},
    outside:{key:'clinicToCity',eye:[9.76,1.65,53.8],aim:[20.4,1.36,53.9]},
  },
  classroom:{
    axis:'z',mid:CAMPUS_DOOR,half:SCHOOL_GATE.half,inGate:SCHOOL_GATE.in,outGate:SCHOOL_GATE.out,
    inside:{key:'cityEnterSchool',eye:[CAMPUS_DOOR,1.65,5.03],aim:[-.83,1.19,-4.05]},
    outside:{key:'schoolToCity',eye:[39.97,1.65,54.52],aim:[35.4,1.38,58.7]},
  },
  pool:{
    axis:'z',mid:LIDO_ENTRY.x,half:LIDO_GATE.half,inGate:LIDO_GATE.in,outGate:LIDO_GATE.out,
    inside:{key:'cityEnterPool',eye:[6.18,1.65,7.08],aim:[4.16,1.04,-9.60]},
    outside:{key:'poolToCity',eye:[-24.25,1.65,73.58],aim:[-23.8,1.32,86.8]},
  },
  arcadeHall:{
    axis:'z',mid:westStreetDoor.x,half:westStreetDoor.half,inGate:westStreetDoor.inGate,outGate:westStreetDoor.outGate,
    inside:{key:'cityEnterArcade',eye:[9.10,1.65,12.65],aim:[9.10,2.48,4.5]},
    outside:{key:'arcadeToCity',eye:[29.1,1.65,84.24],aim:[23.5,1.32,87.23]},
  },
};

// Both sides use the same +X/+Z heading. The two gate positions bracket
// the seam, so one forward step can never activate the return link.
export const cityLinks:readonly RoomLink[]=cityVenues.flatMap((venue):[RoomLink,RoomLink]=>{
  const {axis,mid,half,inGate,outGate,inside,outside}=doorways[venue];
  const origin=CITY_ORIGINS[venue],along=axis==='x'?origin.z:origin.x;
  return [
    {from:'seasideTerminus',to:venue,axis,direction:-1,gate:origin[axis]+inGate,
      band:[along+mid-half,along+mid+half],offset:[-origin.x,-origin.z],arrival:inside},
    {from:venue,to:'seasideTerminus',axis,direction:1,gate:outGate,
      band:[mid-half,mid+half],offset:[origin.x,origin.z],arrival:outside},
  ];
});
