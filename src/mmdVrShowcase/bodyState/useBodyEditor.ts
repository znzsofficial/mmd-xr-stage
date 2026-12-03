import {useLayoutEffect,useState} from 'react';
import {useLanguageStore} from '../../languageStore';
import {useBackpack} from '../backpack/store';
import {useMmdVrStore} from '../mmdVrStore';
import {actions,destination,line,type Action,type Row} from './controlRows';
import {DEFAULT_BODY_PROFILE,type BodyProfile} from './data';
import {action,editorControls,mainPages,pageTitle,parentPage,type Page} from './editor/controls';
import {lactationRows} from './editor/lactationPages';
import {shapeRows} from './editor/shapePages';
import {beginBodyPreview,cancelBodyPreview,disableBodyState,commitBodyPreview,inspectBody,patchBodyPreview,restoreBodyProfile,useBodyState} from './store';

export type BodyActor = {assetId:string;runtimeId:string};
export type BodyEditorEntry = {initialSection?:typeof mainPages[number];backLabel?:string};

function previousBodyValues(before:BodyProfile,after:BodyProfile):Partial<BodyProfile>{
  const previous:Partial<BodyProfile>={};
  function remember<K extends keyof BodyProfile>(key:K){
    if(before[key]!==after[key])previous[key]=before[key];
  }
  for(const key of Object.keys(DEFAULT_BODY_PROFILE) as (keyof BodyProfile)[])remember(key);
  // Undoing an on/off change restores the supply from before that mode change.
  if(previous.lactating!==undefined){
    previous.left=before.left;
    previous.right=before.right;
  }
  return previous;
}

export function useBodyEditor({assetId,runtimeId,initialSection='chest',backLabel}:BodyActor&BodyEditorEntry) {
  const zh=useLanguageStore(s=>s.language==='zh');
  const sectionLabel=useLanguageStore(s=>s.t('actorBodyState'));
  const l=(cn:string,en:string)=>zh?cn:en;
  const [page,setPage]=useState<Page>(initialSection),[fitParent,setFitParent]=useState<Page>('more');
  const [morphPage,setMorphPage]=useState(0);
  const [undo,setUndo]=useState<{kind:'save'|'clear';previous:Partial<BodyProfile>|undefined}|null>(null);
  const [feedback,setFeedback]=useState<'discarded'|'restored'|null>(null);
  const saved=useBodyState(s=>s.byAsset[assetId]);
  const draft=useBodyState(s=>s.draft?.assetId===assetId?s.draft.value:null);
  const support=useBodyState(s=>s.support[assetId]?.runtimeId===runtimeId?s.support[assetId]:undefined);
  const name=useBackpack(s=>s.entries.find(e=>e.id===assetId)?.file.name??'');
  const hidden=useBackpack(s=>!s.live[assetId]?.visible);
  const busy=useBackpack(s=>s.busy||s.selected!==assetId||s.live[assetId]?.runtimeId!==runtimeId);
  const blocked=useMmdVrStore(s=>s.physicsBusy||s.assetLoad.running||s.physicsFatal)||busy||hidden;
  useLayoutEffect(()=>inspectBody(assetId,runtimeId),[assetId,runtimeId]);

  function go(to:Page){
    if(to==='fit')setFitParent(page);
    setPage(to);
  }
  const up=parentPage(page,fitParent);
  const parentName=up?pageTitle(up,l):'';
  const back=up?l(`返回${parentName}`,`Back to ${parentName}`):draft?l('不保存并退出','Exit without saving'):backLabel??l('返回角色','Back to actor');
  const nav=up||hidden?[]:mainPages.map(to=>action(pageTitle(to,l),()=>go(to),{active:to===page}));
  const status=draft?l('草稿未保存 · 切栏保留','Unsaved draft · shared across tabs'):
    feedback==='discarded'?l('已放弃，恢复角色原值','Changes discarded · original values restored'):feedback==='restored'?l('已撤销，恢复角色原值','Undone · original values restored'):
    undo?.kind==='clear'?l('已清除本角色设置','Actor settings cleared'):undo?l('已保存到角色','Saved to actor'):null;
  const header={name,page,title:up?pageTitle(page,l):sectionLabel,sectionLabel,nav,status:hidden?null:status,back,
    backAction:up?action(back,()=>setPage(up),{quiet:true}):null,blocked,inDraft:!!draft};
  const footer:Action[]=[];
  if(hidden)return {...header,rows:[line(l('请先显示此角色，再编辑身体设置。','Show this actor on stage to edit body settings.'))],footer};

  // Browsing only inspects the model. All pages edit the same actor draft,
  // and returning to a parent page does not commit or cancel it.
  function canEditNow(){
    const b=useBackpack.getState(),s=useMmdVrStore.getState(),live=b.live[assetId],owner=useBodyState.getState().inspection;
    return !blocked&&b.selected===assetId&&live?.visible&&live.runtimeId===runtimeId&&owner?.assetId===assetId&&owner.runtimeId===runtimeId&&
      !b.busy&&!b.draft&&!s.physicsBusy&&!s.physicsFatal&&!s.assetLoad.running;
  }
  const start=()=>canEditNow()&&beginBodyPreview(assetId,true);
  const patch=(change:Partial<BodyProfile>)=>{
    const s=useBodyState.getState(),current=s.draft?.assetId===assetId?s.draft.value:s.byAsset[assetId]??DEFAULT_BODY_PROFILE;
    // Selecting the current mode or reselecting the current model morph is browsing.
    if((Object.keys(change) as (keyof BodyProfile)[]).some(k=>current[k]!==change[k])&&start()){
      patchBodyPreview(assetId,change);
    }
  };
  const ui=editorControls(l,saved,draft,go,patch);
  const disable=()=>{
    const current=useBodyState.getState(),previous=current.byAsset[assetId];
    if(!canEditNow()||!previous||current.draft)return;
    disableBodyState(assetId);
    setUndo({kind:'clear',previous});setFeedback(null);setPage('chest');
  };
  function rows():Row[]{
    switch(page){
      case 'more':
        return [destination(ui.link('contact'),l('调整按压幅度和回弹时间','Adjust compression and recovery')),
          destination(ui.link('fit'),l('选择角色自带的胸型','Choose a shape from this model')),
          ...(saved&&!draft?[actions(action(l('清除本角色设置','Clear actor settings'),disable,{danger:true}))]:[])];
      case 'chest': case 'fit': case 'morphs': case 'contact': case 'sensitivity':
        return shapeRows(page,ui,support,{page:morphPage,setPage:setMorphPage});
      case 'milk':return lactationRows(ui);
    }
  }

  if(draft){
    footer.push(action(l('放弃改动','Discard changes'),()=>{if(canEditNow()){cancelBodyPreview(assetId);setFeedback('discarded');}}),action(l('保存到角色','Save to actor'),()=>{
      const current=useBodyState.getState();if(!canEditNow()||current.draft?.assetId!==assetId)return;
      const saved=current.byAsset[assetId];
      const previous=saved?previousBodyValues(saved,current.draft.value):undefined;
      commitBodyPreview(assetId);
      setUndo({kind:'save',previous});setFeedback(null);
    },{primary:true}));
  }else if(undo){
    footer.push(action(undo.kind==='clear'?l('撤销清除','Undo clear'):l('撤销保存','Undo save'),()=>{
      if(!canEditNow()||useBodyState.getState().draft)return;
      if(!undo.previous)disableBodyState(assetId);
      else if(Object.keys(undo.previous).length)restoreBodyProfile(assetId,undo.previous);
      setUndo(null);setFeedback('restored');
    },{quiet:true}));
  }
  return {...header,rows:rows(),footer};
}
