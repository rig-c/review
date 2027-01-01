/** Token ownership is independent of package discovery and workspace startup. */
import {HANDOFF_FLAGS} from './handoff.ts';

const handoffUsage='[--config <path> [--parts <dir>] [--source <png> --full <dir> [--head <dir>]] [--keypoints <file>]]';
export const usage='Usage: rig-review open <dir> [<dir> ...] [--animation-for <index> <name>] [--reference <video>] [--compare <dir>] [--animation <name>] [--control] [--direct] [--view-only] [--project <create-root> [(--project-version <rig> [--post-version <post>] | --project-draft <id> [--parts-verdict-dir <dir>])]] '+handoffUsage+'\n       rig-review open <current> --previous <previous> [--current-label <label>] [--previous-label <label>] [--current-atlas <relative.atlas>] [--previous-atlas <relative.atlas>] [--map-clip <current> <previous>]… [--no-clip-map]\n       --config declares the producer handoff (wins over the review.json "producer" block and discovery of config.json, rig/config.json, ../config.json beside an opened out/); feedback and control take the same flags; --view-only opens without a producer handoff.\n       open is managed by default: one owner workspace at 127.0.0.1:4318 (RIG_REVIEW_FRONT_PORT overrides) hosts targets in one process; --animation applies to all targets, --animation-for overrides one 1-based target, and --direct keeps a separate single-target worker.\n       rig-review control <dir> [--reference <video>] [--compare <dir>] [--animation <name>] '+handoffUsage+' [--project <create-root> --project-version <rig> [--post-version <post>]] [--page <id> --expected-revision <n> --command <JSON> --wait-ms <n>]\n       rig-review feedback <dir> [--reference <video>] [--compare <dir>] [--animation <name>] '+handoffUsage+' [--project <create-root> --project-version <rig> [--post-version <post>]] [--format json|issue] [--correction <item id>]\n       rig-review <dir> <dir> ... [--animation <name>] [--animation-for <index> <name>] [--port 4318] [--reference <video>] [--view-only] [--control] '+handoffUsage+'\n       Foreground multi owns a new workspace in this CLI process; a compatible existing owner is joined and the launcher exits. Multi --port accepts 1..65535; single foreground keeps 4317 and --port 0.\n       Usage: bun run review -- <review.json|output-directory> [--port 4317] [--checkpoint ID] [--view-only]\n       bun run check -- <review.json|output-directory>\n       bun run feedback -- <review.json|output-directory>\n       bun run review -- compare <a> <b> --reference <video> --animation <name> [--port 4317]\n       bun run check -- compare <a> <b> --reference <video> --animation <name>\n       bun run feedback -- compare <a> <b> --reference <video> --animation <name>\n       rig-review parts <build root | parts dir | review package> [--rig <file>] [--mesh-report <file>] [--check <file>] [--verdict <file>] [--painting <png>] [--by <name>] [--format json|issue] [--correction <item id> --parts-file <inventory> [--part-note <part>]] [--port <n>]\n       rig-review strip <package> --reference <declared-video-id> --animation <name> (--frames FIRST:LAST | --all-feedback) [--json] [--out path]\n       rig-review strip compare <a> <b> --reference <video> --animation <name> (--basis a|b --frames FIRST:LAST | --all-feedback) [--json] [--out path]\n       rig-review session --help\n       rig-review --version';

/** `--config` → `config` for the producer handoff flags (#101), else null. */
export function handoffOption(flag:string):(typeof HANDOFF_FLAGS)[number]|null {const name=flag.slice(2);return flag.startsWith('--')&&(HANDOFF_FLAGS as readonly string[]).includes(name)?name as (typeof HANDOFF_FLAGS)[number]:null;}
export const projectFlags = ['--project','--project-version','--post-version','--project-draft','--parts-verdict-dir'];
const previousFlags = {'--previous':'previous','--current-label':'currentLabel','--previous-label':'previousLabel',
 '--current-atlas':'currentAtlas','--previous-atlas':'previousAtlas'} as const;

export function foregroundPort(value: string, range = '0…65535'): number {
 const port = Number(value);
 if (!value.trim() || !Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`--port: expected integer ${range}`);
 return port;
}

/** Collect common arguments and indexed overrides before applying them to each target. */
export function openOperands(args: readonly string[]) {
 const inputs: string[] = [];
 const common: string[] = [];
 const animations = new Map<number, string>();
 const clipMap = new Map<string,string>();
 const previous: Partial<Record<(typeof previousFlags)[keyof typeof previousFlags], string>> & {noClipMap?: boolean} = {};
 const booleanFlags = ['--control', '--direct', '--view-only'];
 const valueFlags = ['--reference', '--compare', '--animation', ...projectFlags, ...HANDOFF_FLAGS.map(flag => '--' + flag)];
 for (let index = 0; index < args.length; index++) {
  const flag = args[index]!;
  if (flag === '--map-clip') {
   const current = args[++index], clip = args[++index];
   if (current===undefined || clip===undefined) throw new Error('OPEN_OPTION_INVALID --map-clip: expected current and previous clip names');
   if (clipMap.has(current)) throw new Error(`OPEN_OPTION_INVALID --map-clip: duplicate current clip ${JSON.stringify(current)}`);
   clipMap.set(current,clip);
  } else if (flag === '--no-clip-map') {
   if (previous.noClipMap) throw new Error('OPEN_OPTION_INVALID --no-clip-map: duplicate option');
   previous.noClipMap=true;
  } else if (Object.hasOwn(previousFlags,flag)) {
   const field = previousFlags[flag as keyof typeof previousFlags];
   const value = args[++index];
   if (value===undefined || (field==='previous' && (!value || value.startsWith('--'))))
    throw new Error(`OPEN_OPTION_INVALID ${flag}: Missing value for ${flag}`);
   if (previous[field]!==undefined) throw new Error(`OPEN_OPTION_INVALID ${flag}: duplicate option`);
   previous[field]=value;
  } else if (flag === '--animation-for') {
   const target = args[++index], animation = args[++index];
   if (target === undefined || !/^[1-9]\d*$/.test(target) || !Number.isSafeInteger(Number(target)) || animation === undefined || animation === '') {
    throw new Error('OPEN_OPTION_INVALID --animation-for: expected a positive target index and animation name');
   }
   const targetIndex = Number(target);
   if (animations.has(targetIndex)) throw new Error(`OPEN_OPTION_INVALID --animation-for: duplicate target index ${target}`);
   animations.set(targetIndex, animation);
  } else if (booleanFlags.includes(flag)) {
   common.push(flag);
  } else if (valueFlags.includes(flag)) {
   const value = args[++index];
   if (value === undefined || value === '') throw new Error(`OPEN_OPTION_INVALID ${flag}: Missing value for ${flag}`);
   common.push(flag, value);
  } else if (flag.startsWith('--')) {
   throw new Error(`OPEN_OPTION_INVALID ${flag}: Unknown open option ${flag}`);
  } else {
   inputs.push(flag);
  }
 }
 if (inputs.length === 0) throw new Error(usage);
 for (const target of animations.keys()) {
  if (target > inputs.length) throw new Error(`OPEN_OPTION_INVALID --animation-for: target index ${target} exceeds ${inputs.length} input(s)`);
 }
 return {inputs, common, animations, clipMap, previous};
}

/** Multi detection consumes known option values before counting folder operands. */
export function foregroundArguments(args: readonly string[]) {
 const values = ['--port', '--checkpoint', '--reference', '--compare', '--animation', ...projectFlags,
  ...HANDOFF_FLAGS.map(flag => '--' + flag)];
 const booleans = ['--view-only', '--control', '--direct'];
 const operands: string[] = [], forwarded: string[] = [];
 const unsupported = new Set(['--checkpoint', '--compare', '--direct', ...projectFlags]);
 const refused: string[] = [];
 let port: number | undefined, help = false, duplicatePort = false;
 for (let index = 0; index < args.length; index++) {
  const flag = args[index]!;
  if (flag === '--help' || flag === '-h') {help = true; continue;}
  if (unsupported.has(flag)) refused.push(flag);
  if (flag === '--animation-for') {
   forwarded.push(flag, ...args.slice(index + 1, index + 3)); index += 2;
  } else if (flag === '--port') {
   duplicatePort = port !== undefined;
   port = Number(args[++index]);
  } else if (values.includes(flag)) {
   forwarded.push(flag); if (args[index + 1] !== undefined) forwarded.push(args[++index]!);
  } else if (booleans.includes(flag)) forwarded.push(flag);
  else if (!flag.startsWith('-')) {operands.push(flag); forwarded.push(flag);}
  // Preserve the legacy validator's unknown-option and help precedence.
  else return null;
 }
 if (operands.length < 2) return null;
 if (help) return {forwarded, port, help};
 if (refused.length) throw new Error('OPEN_OPTION_INVALID ' + refused[0] + ': unsupported for foreground multi-target review');
 if (duplicatePort || port !== undefined && (!Number.isSafeInteger(port) || port < 1 || port > 65535)) {
  throw new Error('OPEN_OPTION_INVALID --port: foreground multi-target review expects integer 1..65535');
 }
 return {forwarded, port, help};
}

/** Formatting is CLI-only; session lookup/save contracts remain unchanged. */
export function feedbackFormat(args:string[]):{args:string[];format:'json'|'issue';correctionId?:string} {
 const remaining:string[]=[];let format:'json'|'issue'='json',seen=false,inputs=-1;
 let correctionId:string|undefined;
 for(let i=0;i<args.length;i++){
  const token=args[i]!;
  // Compare owns its next two positional inputs, even when they look like flags.
  if(inputs>0){remaining.push(token);inputs--;continue;}
  if(token==='--correction'&&inputs===0){
   if(correctionId!==undefined)throw new Error('feedback --correction: duplicate option');
   correctionId=args[++i];if(!correctionId||correctionId.startsWith('--'))throw new Error('feedback --correction: expected feedback item id');continue;
  }
  if(token==='--format'){
   if(seen)throw new Error('feedback --format: duplicate option');seen=true;
   const value=args[++i];if(value!=='json'&&value!=='issue')throw new Error('feedback --format: expected json | issue');format=value;continue;
  }
  remaining.push(token);
  if(inputs<0){inputs=token==='compare'?2:0;continue;}
  // The existing CLI consumes option/value pairs. Leave their validation to it;
  // in particular, --animation may legitimately own the value "--format".
  const value=args[++i];if(value!==undefined)remaining.push(value);
 }
 return {args:remaining,format,correctionId};
}
/** Help flags are options; positional inputs and known option values remain literal. */
export function commandHelpRequested(args:readonly string[],command:'open'|'review'|'check'|'feedback'):boolean {
 if(args[0]==='--help'||args[0]==='-h')return true;
 const compare=command!=='open'&&args[0]==='compare';
 const handoff=HANDOFF_FLAGS.map(f=>'--'+f),flags=command==='open'?['--reference','--compare','--animation',...Object.keys(previousFlags),...projectFlags,...handoff]:compare?['--reference','--animation','--port']:['--port','--checkpoint','--reference','--compare','--animation',...handoff,...(command==='feedback'?projectFlags:[])];
 for(let i=command==='open'?0:compare?3:1;i<args.length;){
  const flag=args[i];if(flag==='--help'||flag==='-h')return true;
  if(command==='open'&&(flag==='--animation-for'||flag==='--map-clip')){i+=3;continue;}
  if(command==='open'&&!flag?.startsWith('--')){i++;continue;}
  if((command==='open'&&(flag==='--control'||flag==='--direct'||flag==='--view-only'||flag==='--no-clip-map'))||(command==='review'&&flag==='--view-only')){i++;continue;}if(!flags.includes(flag!))return false;i+=2;
 }
 return false;
}
