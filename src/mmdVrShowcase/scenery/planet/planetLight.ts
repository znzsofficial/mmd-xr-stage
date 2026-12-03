import {Vector3} from 'three';

export const PLANET_SUN:[number,number,number]=[-5,3.2,3.8];
export const sunDirection=new Vector3(...PLANET_SUN).normalize();
