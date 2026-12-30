import type {AnimationInspection,InspectionTrack} from '../src/animation-inspection.ts';
import type {AnimationOpBuilder} from '../src/animation-ops.ts';
import type {AnimationPanelOptions,SelectedAnimationKey} from './animation-inspection.ts';
import type {DraftKey} from './animation-timeline-math.ts';
import type {AnimationSourceView} from './rebuild-client.ts';

// Controllers read live values because event handlers outlive individual renders.
export interface AnimationView {
 readonly options:AnimationPanelOptions;
 readonly animation:string;
 readonly inspection:AnimationInspection|null;
 readonly source:AnimationSourceView|null;
 readonly builder:AnimationOpBuilder|null;
 readonly isBusy:boolean;
 readonly zoom:number;
 readonly runtimeDuration:number;
 at:number;
 track:InspectionTrack|null;
 channel:number;
 selectedKey:SelectedAnimationKey|null;
 selectedKeys:SelectedAnimationKey[];
 draftDocument():unknown;
 readDraftTrackKeys(trackIndex:number):DraftKey[];
 autoSyncPoseModeFromProperty(property:string|undefined):void;
 renderChannels():void;
}
