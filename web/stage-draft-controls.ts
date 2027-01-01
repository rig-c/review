/** Preserve original option nodes and control state until the new player commits. */
export function captureDraftControls(screenDom:Pick<Document,'getElementById'|'querySelectorAll'>){
 const prevInspectorStates=[...screenDom.querySelectorAll<HTMLElement>('[data-inspector]')].map(node=>({node,pressed:node.getAttribute('aria-pressed'),selected:node.getAttribute('aria-selected')}));
 const partSetNode=screenDom.getElementById('part-set') as HTMLSelectElement|null;
 const keepSet=!partSetNode||partSetNode.disabled?'':partSetNode.value;
 const animSelect=screenDom.getElementById('animation-select') as HTMLSelectElement|null;
 const prevAnimationOptions=animSelect?[...animSelect.childNodes]:[];
 const prevAnimationControl=animSelect?{disabled:animSelect.disabled,value:animSelect.value}:null;
 const prevSetOptions=partSetNode?[...partSetNode.childNodes]:[];
 const prevSetControl=partSetNode?{disabled:partSetNode.disabled,value:partSetNode.value}:null;
 const prevStageControls=['rig-empty','player-state','renderer-state','layer-images','layer-mesh','layer-bones'].map(id=>{
  const node=screenDom.getElementById(id) as HTMLInputElement|null;
  return {node,hidden:node?.hidden,disabled:node?.disabled,text:node?.textContent};
 });
 function updateAnimations(options:HTMLOptionElement[]){
  if(!animSelect)return;
  animSelect.replaceChildren(...options);
  animSelect.disabled=options.length===0;
  animSelect.value='';
 }
 function restoreInspectors(){
  for(const {node,pressed,selected} of prevInspectorStates){
   if(pressed===null)node.removeAttribute('aria-pressed');else node.setAttribute('aria-pressed',pressed);
   if(selected===null)node.removeAttribute('aria-selected');else node.setAttribute('aria-selected',selected);
  }
 }
 function restore(){
  if(animSelect&&prevAnimationControl){animSelect.replaceChildren(...prevAnimationOptions);Object.assign(animSelect,prevAnimationControl);}
  if(partSetNode&&prevSetControl){partSetNode.replaceChildren(...prevSetOptions);Object.assign(partSetNode,prevSetControl);}
  for(const {node,hidden,disabled,text:priorText} of prevStageControls){
   if(!node)continue;
   node.hidden=hidden!;node.disabled=disabled!;
   if(node.id==='player-state'||node.id==='renderer-state')node.textContent=priorText!;
  }
 }
 return {animSelect,partSetNode,keepSet,updateAnimations,restoreInspectors,restore};
}

export function showDraftLabel(screenDom:Pick<Document,'getElementById'|'querySelector'>,text:string){
 let label=screenDom.getElementById('stage-draft-label');
 if(!label){
  label=document.createElement('p');
  label.id='stage-draft-label';
  label.setAttribute('data-i18n','Draft rig · structure evidence only');
  screenDom.querySelector('.viewbar')?.prepend(label);
 }
 if(label.textContent!==text)label.textContent=text;
}
