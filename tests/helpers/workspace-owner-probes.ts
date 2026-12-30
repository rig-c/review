// Fixed owner-test operations; CDP passes all variable inputs by value, never as source.
export const ownerTargetFunction = `async function (tabs,index,probe,first,second,third) {
  if (document.querySelectorAll(tabs)[index]?.getAttribute('aria-selected')!=='true') return;
  switch (probe) {
    case 'rigReady': {
      const animation=document.querySelector('#animation-select'), canvas=document.querySelector('#rig-root canvas');
      return !!animation && animation.value===first && document.documentElement.lang===second &&
        !!canvas && canvas.width>0 && canvas.height>0 && document.querySelector('#player-state')?.textContent===third;
    }
    case 'commentArmed':
      return document.querySelector('#rig-viewport').classList.contains('stage-comment-mode') &&
        document.querySelector('#workspace-communication').getClientRects().length>0;
    case 'commentComposer': return !!document.querySelector('.stage-comment-composer input');
    case 'commentSaved':
      return !document.querySelector('.stage-comment-composer') &&
        [...document.querySelectorAll('.stage-comment-summary')].some(node=>node.textContent.includes('Synthetic saved comment'));
    case 'rigPlaying': return document.querySelector('#play').getAttribute('aria-label')===first;
    case 'pairReady': {
      if(document.documentElement.lang!==first)return false;
      try{
        const video=document.querySelector('#reference-video'),trace=JSON.parse(document.querySelector('#trace').textContent);
        return video.readyState>=2 && video.videoWidth>0 && video.videoHeight>0 && !video.seeking &&
          trace.presentation.status==='drawn' && !!trace.presentation.lastDrawn &&
          ['a','b'].every(side=>trace.renderers[side].phase==='drawn' &&
            !!document.querySelector('#'+side+'-root canvas'));
      }catch{return false;}
    }
    case 'pairMode':
      if (!(document.querySelector('#stage-layout').dataset.workspaceMode===second &&
        document.querySelector('header .mode-switch [data-mode="'+first+'"]').getAttribute('aria-pressed')==='true' &&
        document.querySelector('#app > header .mode-switch [data-mode="'+first+'"]:enabled')?.getAttribute('aria-pressed')==='true')) return false;
      if (third===undefined) return true;
      // Animate checks the mode and the retained side in the same guarded call.
      return pairSideIs(third);
    case 'pairSide': return pairSideIs(first);
    case 'buildBLabel': {
      const trace=JSON.parse(document.querySelector('#trace').textContent);
      const seconds=trace.presentation?.inspection?.b;
      const frame=trace.reviewFrames?.b ?? trace.rawFloorFrames?.b ?? '—';
      return {
        actual:document.querySelector('#b-label').innerText,
        expected:Number.isFinite(seconds) ? first+' · F'+frame+' · '+seconds.toFixed(3)+' s' : null,
      };
    }
    case 'pairPlaying': return !document.querySelector('#reference-video').paused;
    case 'rigMetadata': {
      const response=await fetch(first);
      if(!response.ok)throw Error('Bound rig metadata HTTP '+response.status);
      const source=await response.json();
      return {animation:document.querySelector('#animation-select').value,renderer:document.querySelector('#renderer-state').textContent,
        canvasCount:document.querySelectorAll('#rig-root canvas').length,sourceHash:source.sourceHash,rigHash:source.reviewedSource.rig.sha256};
    }
    case 'pairMetadata': {
      const response=await fetch(first);
      if(!response.ok)throw Error('Bound Compare metadata HTTP '+response.status);
      return response.json();
    }
  }
  function pairSideIs(side) {
    return document.querySelector('#stage-layout').dataset.editSide===side &&
      window.rigReviewEditor.pickedSide()===side &&
      ['reference','a','b'].every(target=>document.querySelector('#'+target+'-pane').getClientRects().length>0);
  }
}`;
export type OwnerProbe = 'rigReady' | 'commentArmed' | 'commentComposer' | 'commentSaved' | 'rigPlaying' |
  'pairReady' | 'pairMode' | 'pairSide' | 'buildBLabel' | 'pairPlaying' | 'rigMetadata' | 'pairMetadata';
