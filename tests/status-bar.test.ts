import {test,expect} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {mountedRigStatus} from './helpers/workspace-status-dom.ts';
/** #74: the footer's height must not depend on its text. Per-frame readouts (renderer label, layer state)
 * grow and shrink; a wrapping footer moved the stage bottom by one text line several times a second. */
const rule=(css:string,selector:string)=>{const m=css.match(new RegExp('(?:^|[}\\s])'+selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\{([^}]*)\\}'));return m?m[1]!:null;};
test('the shared status bar keeps a fixed height and single-line readouts with or without a footer',async()=>{
 const css=await readFile(new URL('../web/styles.css',import.meta.url),'utf8');
 const selector=':is(footer,.status-bar)',footer=rule(css,selector);expect(footer).not.toBeNull();
 expect(footer).toContain('flex-wrap:nowrap');expect(footer).toMatch(/(^|;)height:\d+px/);expect(footer).toContain('overflow:hidden');
 const readouts=rule(css,'.status-readouts');expect(readouts).not.toBeNull();expect(readouts).toContain('flex-wrap:nowrap');
 const each=rule(css,'.status-readouts>*');expect(each).not.toBeNull();expect(each).toContain('white-space:nowrap');expect(each).toContain('text-overflow:ellipsis');
 for(const block of css.matchAll(/@media[^{]*\{((?:[^{}]*\{[^}]*\})*)\}/g)){const inner=rule(block[1]!,selector);if(inner)expect(inner).not.toMatch(/flex-wrap:wrap|height:auto/);}
 expect((await mountedRigStatus()).footer.tagName).toBe('FOOTER');
 expect((await mountedRigStatus(true)).footer.tagName).toBe('DIV');
});

test('#232: shared pane labels float above the drawing and transport readouts use tabular numbers',async()=>{
 const css=await readFile(new URL('../web/styles.css',import.meta.url),'utf8');
 expect(rule(css,'.pane-label')).toContain('position:absolute');
 expect(rule(css,'.pane-label')).toContain('pointer-events:none');
 expect(rule(css,'.transport output')).toContain('font-variant-numeric:tabular-nums');
 expect(rule(css,'.transport output')).toContain('white-space:nowrap');
 expect(rule(css,'.zoom-controls output')).toContain('font-variant-numeric:tabular-nums');
 const stageFoot=rule(css,'.stage-footer');expect(stageFoot).not.toBeNull();
 expect(stageFoot).toContain('flex-wrap:nowrap');expect(stageFoot).toMatch(/(^|;)height:\d+px/);expect(stageFoot).toContain('overflow:hidden');
 expect(rule(css,'.stage-footer>*')).toContain('text-overflow:ellipsis');
});
