/** Capture the clipped viewport and bind the bounded PNG to its pixel digest. */
import type {MarkRegion,StageComment} from '../src/stage-comment.ts';
import {paintInspectionViewport,pixelAlignedCrop,type ViewportCapture} from './viewport-capture.ts';
import type {CommentUiPose} from './stage-comments-model.ts';
import {t} from './i18n.ts';

export async function captureCommentCrop(pose:CommentUiPose,capture:ViewportCapture,r:MarkRegion,padded:MarkRegion):Promise<StageComment['crop']>{
 const pane=capture.pane,bounds=pane.getBoundingClientRect(),ratio=globalThis.devicePixelRatio||1;
 const {x:left,y:top,width,height}=pixelAlignedCrop(padded,{x:bounds.left+pane.clientLeft,y:bounds.top+pane.clientTop},ratio);
 if(width<=0||height<=0)throw new Error(t('COMMENT_CROP_UNAVAILABLE: mark is outside the viewport'));
 const out=document.createElement('canvas'),stroke=getComputedStyle(document.documentElement).getPropertyValue('--link').trim()||'#3b82f6';
 let scale=Math.min(ratio,768/width,768/height),png='';
 while(true){
  out.width=Math.max(1,Math.round(width*scale));out.height=Math.max(1,Math.round(height*scale));
  const sx=out.width/width,sy=out.height/height,s=Math.min(sx,sy),ctx=out.getContext('2d')!;
  ctx.scale(sx,sy);ctx.translate(-left,-top);
  paintInspectionViewport(ctx,{x:left,y:top,width,height},capture,pose);
  const pad=1/s,mw=Math.min(Math.max(3/s,r.width),Math.max(1/s,width-2*pad)),mh=Math.min(Math.max(3/s,r.height),Math.max(1/s,height-2*pad));
  const mx=Math.max(left+pad,Math.min(r.x,left+width-pad-mw)),my=Math.max(top+pad,Math.min(r.y,top+height-pad-mh));
  ctx.strokeStyle=stroke;ctx.lineWidth=2/s;ctx.strokeRect(mx,my,mw,mh);
  png=out.toDataURL('image/png');
  if(png.length<=200000||out.width===1&&out.height===1)break;
  const next=scale*Math.min(.85,Math.sqrt(185000/png.length));
  scale=Math.max(1,Math.round(width*next))===out.width&&Math.max(1,Math.round(height*next))===out.height?Math.min((out.width-1)/width,(out.height-1)/height):next;
 }
 if(png.length>200000)throw new Error(t('COMMENT_CROP_LIMIT: mark a smaller region (PNG limit 150 KiB)'));
 const bytes=Uint8Array.from(atob(png.split(',')[1]!),c=>c.charCodeAt(0)),sha256=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');
 return {path:`comment-crops/${sha256}.png`,sha256,png,width:out.width,height:out.height};
}
