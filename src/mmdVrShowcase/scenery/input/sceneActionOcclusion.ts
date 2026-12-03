import {Box3,Ray,Vector3} from 'three';
import {useBackpack} from '../../backpack/store';

const ray=new Ray(), bounds=new Box3(), center=new Vector3(), size=new Vector3(), point=new Vector3();

/** Test only the current, displayed actor and prop bounds before the control face. */
export function visibleAssetOccludes(from:Vector3,to:Vector3,endTolerance:number){
  const limit=from.distanceTo(to)-endTolerance;
  ray.origin.copy(from);
  ray.direction.subVectors(to,from).normalize();
  for(const item of Object.values(useBackpack.getState().live)){
    if(!item.visible||!item.bounds)continue;
    bounds.setFromCenterAndSize(center.fromArray(item.bounds.center),size.fromArray(item.bounds.size));
    if(bounds.containsPoint(from))return true;
    if(ray.intersectBox(bounds,point)&&from.distanceTo(point)<limit)return true;
  }
  return false;
}
