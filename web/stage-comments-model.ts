/** Host contracts and row adapters for the shared comment controller. */
import type {ModelAssets,PosedFrame} from '@rig-c/play';
import type {ViewportCapture} from './viewport-capture.ts';
import type {CompareSession} from '../src/compare-session.ts';
import type {Feedback} from '../src/session.ts';
import type {JobAnsweredDirectionFeedback} from '../src/job-contract.ts';
import type {ControlNumericCamera} from '../src/control.ts';
import type {MarkPoint,MarkRegion,StageComment} from '../src/stage-comment.ts';
import type {RigAnchor} from './stage-comment-anchor.ts';

export interface CommentPose {
 mode:StageComment['mode'];camera:ControlNumericCamera;frame:StageComment['frame'];timeBasis?:StageComment['timeBasis'];time:number;animation:string|null;
 turn:unknown;sourceHash:string;modelHash:string|null;referenceHash:string|null;referenceId:string|null;frameReason?:string;
 capture?:ViewportCapture;rig:string;side?:'a'|'b';posed?:PosedFrame;assets?:ModelAssets;media?:HTMLVideoElement|HTMLImageElement;
 projection?:{worldToPane:(point:MarkPoint)=>MarkPoint;paneToWorld:(point:MarkPoint)=>MarkPoint;clip:MarkRegion};
}
export interface CommentRow {id:string;summary:string;context?:unknown}
export interface CommentUiPose extends Partial<Omit<CommentPose,'mode'>> {mode:string;camera:ControlNumericCamera}
export interface CommentUiMark extends Partial<Omit<StageComment,'mode'>> {mode:string;viewport:StageComment['viewport'];screen:MarkRegion;world:MarkRegion;crop:StageComment['crop'];bookmark:unknown}
/** A codec supplies only source-specific evidence; the controller owns gestures, composition, pins and pixel capture. */
export interface CommentCodec<Row extends CommentRow,Pose extends CommentUiPose> {
 read:(row:Row)=>CommentUiMark|null;signature:(pose:Pose)=>unknown;matches:(mark:CommentUiMark,pose:Pose,row:Row)=>boolean;
 label:(row:Row,mark:CommentUiMark)=>string;
 chips?:(pose:Pose,screen:MarkRegion,existing?:Row)=>{selected:string[];candidates:string[]};
 /** Opt in only when this codec can prepare replacement geometry and fresh pixel evidence. */
 geometry?:boolean;
 update?:(row:Row,summary:string,parts?:string[],geometry?:{pose:Pose;screen:MarkRegion;crop:StageComment['crop']})=>Promise<Row>|Row;
 create:(pose:Pose,view:StageComment['viewport'],screen:MarkRegion,crop:StageComment['crop'],bookmark:unknown,summary:string,parts?:string[])=>Promise<Row>;
}
export interface Host<Row extends CommentRow=Feedback,Pose extends CommentUiPose=CommentPose> {
 toolbar:HTMLElement;toggle?:HTMLButtonElement;listHost?:HTMLElement;openList?:()=>void;hasPicture?:()=>boolean;viewports:Partial<Record<StageComment['viewport'],HTMLElement>>;
 pose:(view:StageComment['viewport'])=>Pose|null;pause:()=>Promise<void>;
 viewportAvailable?:(view:StageComment['viewport'])=>boolean;
 bookmark:()=>unknown;restore:(bookmark:unknown,timeOnly?:boolean,row?:Row)=>Promise<void>;
 feedback:()=>Row[];locked:(id:string)=>boolean;
 add:(feedback:Row,side?:'a'|'b')=>void;changed:()=>void|Promise<void>;draftChanged?:()=>void;error:(message:string)=>void;
 general?:{create:(summary:string)=>Row;matches:(row:Row)=>boolean;rows?:Row[];refusal?:()=>string|null};
 answeredDirectionFeedback?:readonly JobAnsweredDirectionFeedback[];
 rigAnchor?:RigAnchor;
 compareRangeLastFrame?:(side:'a'|'b',animation:string|null)=>number|null;
 renderRow?:(row:Row,element:HTMLElement)=>void;
 /** #1062: the shown still picture a mark names, if any. A still picture has no clock, so its row shows the picture and the place, not a time. */
 picture?:(mark:StageComment)=>string|{name:string}|null;
 refusal?:()=>string|null;blocked:()=>boolean;busy?:()=>boolean;busyError?:(message:string)=>void;shortcutBlocked?:()=>boolean;shortcutActive?:()=>boolean;root?:ParentNode;codec?:CommentCodec<Row,Pose>;
}

export function stageCommentGeneral(notes:{rows:CommentRow[]}|null,refusal:()=>string|null):Host<CommentRow>['general'] {
 return {create:summary=>({id:crypto.randomUUID(),summary}),matches:row=>!('target' in row),...(notes?{...notes,refusal}:{})};
}

export function pairCommentRows(review:{session:Pick<CompareSession,'feedback'>;baseline:Pick<CompareSession,'updatedAt'|'feedback'>;markPairDraftChanged:()=>void}):Pick<Host<CompareSession['feedback'][number]>,'feedback'|'locked'|'add'|'changed'> {
 return {
  feedback:()=>review.session.feedback,
  locked:id=>!!review.baseline.updatedAt&&review.baseline.feedback.some(row=>row.id===id),
  add:(feedback,side)=>review.session.feedback.push({...feedback,side:side??'a'}),
  changed:review.markPairDraftChanged,
 };
}
