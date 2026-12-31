// Interaction test for the read-only BPMN diagram plugin:
//   1. render: claim.bpmn & example-bpmn-complex.bpmn via layout_engine.py, zero errors, pools, closed pools, lanes, tasks, gateways, events, notes, arrows
//   2. display: Display bubble options — Task icons (#btn-task-icons), Notes (#btn-notes), Lane colours (#btn-lane-colors), lane hover, floating pool/lane headers
//   3. export: #more-menu [data-export="bpmn"] visible and downloads valid BPMN 2.0 XML (<definitions + <bpmndi:BPMNDiagram)
//   4. theme: light <-> dark toggle via #more-menu [data-more="theme"] works cleanly without errors
//   5. read-only: body.read-only hides edit controls / #btn-delete-selection, no edit handles, click/dblclick do not edit
//
// Usage:
//   node dev/tests/e2e/e2e_bpmn.mjs [--browser <chrome>] [--page <claim.html>] [--complex <complex.html>] [--section <s1,s2>] [--noanim]
// Exit codes: 0 all passed, 1 setup error, 2 a check failed.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { argOf, findBrowser, launch, sleep } from './cdp.mjs';

const browser = findBrowser(argOf('browser'));
if (!browser) {
  console.error('[ERROR] Chrome/Chromium not found. Pass --browser <path> or set CHROME.');
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const work = mkdtempSync(join(tmpdir(), 'e2e_bpmn_'));

function buildPageFromPath(srcPath, outName) {
  const outPath = join(work, outName);
  const r = spawnSync(
    'python3',
    [join(root, 'scripts', 'layout_engine.py'), '--layout', srcPath, '-o', outPath],
    { encoding: 'utf8' }
  );
  if (r.status !== 0) {
    console.error(`[ERROR] layout_engine.py failed for ${srcPath}:`, r.stdout, r.stderr);
    rmSync(work, { recursive: true, force: true });
    process.exit(1);
  }
  return outPath;
}
const buildPage = (srcRel, outName) => buildPageFromPath(join(root, srcRel), outName);

const allTasksSrc = join(work, 'all-tasks.bpmn');
writeFileSync(allTasksSrc, `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs">
  <process id="p" name="All Task Types" isExecutable="false">
    <startEvent id="s"/>
    <task id="t_plain" name="Plain Task"/>
    <userTask id="t_user" name="User Task"/>
    <serviceTask id="t_service" name="Service Task"/>
    <manualTask id="t_manual" name="Manual Task"/>
    <sendTask id="t_send" name="Send Task"/>
    <receiveTask id="t_recv" name="Receive Task"/>
    <scriptTask id="t_script" name="Script Task"/>
    <businessRuleTask id="t_rule" name="Rule Task"/>
    <subProcess id="t_sub" name="Sub Process"/>
    <callActivity id="t_call" name="Call Activity"/>
    <endEvent id="e"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="t_plain"/>
    <sequenceFlow id="f2" sourceRef="t_plain" targetRef="t_user"/>
    <sequenceFlow id="f3" sourceRef="t_user" targetRef="t_service"/>
    <sequenceFlow id="f4" sourceRef="t_service" targetRef="t_manual"/>
    <sequenceFlow id="f5" sourceRef="t_manual" targetRef="t_send"/>
    <sequenceFlow id="f6" sourceRef="t_send" targetRef="t_recv"/>
    <sequenceFlow id="f7" sourceRef="t_recv" targetRef="t_script"/>
    <sequenceFlow id="f8" sourceRef="t_script" targetRef="t_rule"/>
    <sequenceFlow id="f9" sourceRef="t_rule" targetRef="t_sub"/>
    <sequenceFlow id="f10" sourceRef="t_sub" targetRef="t_call"/>
    <sequenceFlow id="f11" sourceRef="t_call" targetRef="e"/>
  </process>
</definitions>`);

const allEventsSrc = join(work, 'all-events.bpmn');
writeFileSync(allEventsSrc, `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs">
  <process id="p" name="All Event Triggers" isExecutable="false">
    <startEvent id="s_sig" name="Signal Start"><signalEventDefinition id="d1"/></startEvent>
    <startEvent id="s_cond" name="Cond Start"><conditionalEventDefinition id="d2"/></startEvent>
    <startEvent id="s_pmult" name="Parallel Start" parallelMultiple="true"><messageEventDefinition id="d3"/><timerEventDefinition id="d4"/></startEvent>
    <task id="t1" name="Run Step"/>
    <intermediateCatchEvent id="c_link" name="Link Catch"><linkEventDefinition id="d5"/></intermediateCatchEvent>
    <intermediateThrowEvent id="th_link" name="Link Throw"><linkEventDefinition id="d6"/></intermediateThrowEvent>
    <intermediateCatchEvent id="c_esc" name="Esc Catch"><escalationEventDefinition id="d7"/></intermediateCatchEvent>
    <intermediateThrowEvent id="th_esc" name="Esc Throw"><escalationEventDefinition id="d8"/></intermediateThrowEvent>
    <intermediateCatchEvent id="c_mult" name="Multi Catch"><signalEventDefinition id="d9"/><timerEventDefinition id="d10"/></intermediateCatchEvent>
    <intermediateThrowEvent id="th_comp" name="Comp Throw"><compensateEventDefinition id="d11"/></intermediateThrowEvent>
    <boundaryEvent id="b_cancel" name="Cancel Bound" attachedToRef="t1"><cancelEventDefinition id="d12"/></boundaryEvent>
    <boundaryEvent id="b_comp" name="Comp Bound" attachedToRef="t1"><compensateEventDefinition id="d13"/></boundaryEvent>
    <endEvent id="e_term" name="Terminate"><terminateEventDefinition id="d14"/></endEvent>
    <endEvent id="e_cancel" name="Cancel End"><cancelEventDefinition id="d15"/></endEvent>
    <endEvent id="e_mult" name="Multi End"><errorEventDefinition id="d16"/><signalEventDefinition id="d17"/></endEvent>
    <sequenceFlow id="f1" sourceRef="s_sig" targetRef="t1"/>
    <sequenceFlow id="f2" sourceRef="s_cond" targetRef="t1"/>
    <sequenceFlow id="f3" sourceRef="s_pmult" targetRef="t1"/>
    <sequenceFlow id="f4" sourceRef="t1" targetRef="c_link"/>
    <sequenceFlow id="f5" sourceRef="c_link" targetRef="th_link"/>
    <sequenceFlow id="f6" sourceRef="th_link" targetRef="c_esc"/>
    <sequenceFlow id="f7" sourceRef="c_esc" targetRef="th_esc"/>
    <sequenceFlow id="f8" sourceRef="th_esc" targetRef="c_mult"/>
    <sequenceFlow id="f9" sourceRef="c_mult" targetRef="th_comp"/>
    <sequenceFlow id="f10" sourceRef="th_comp" targetRef="e_term"/>
    <sequenceFlow id="f11" sourceRef="b_cancel" targetRef="e_cancel"/>
    <sequenceFlow id="f12" sourceRef="b_comp" targetRef="e_mult"/>
  </process>
</definitions>`);

const phase4Src = join(work, 'phase4-markers.bpmn');
writeFileSync(phase4Src, `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="defs">
  <process id="p" name="Phase 4 Notations" isExecutable="false">
    <startEvent id="s" name="Start"/>
    <task id="t_loop" name="Retry Step" default="f_def"><standardLoopCharacteristics/></task>
    <userTask id="t_par" name="Parallel Review"><multiInstanceLoopCharacteristics/></userTask>
    <serviceTask id="t_seq" name="Seq Batch"><multiInstanceLoopCharacteristics isSequential="true"/></serviceTask>
    <task id="t_comp" name="Undo Charge" isForCompensation="true"/>
    <subProcess id="sub_comb" name="Batch Subprocess" isForCompensation="true"><multiInstanceLoopCharacteristics/></subProcess>
    <boundaryEvent id="b_err" name="Sub Error" attachedToRef="sub_comb"><errorEventDefinition id="d_err"/></boundaryEvent>
    <callActivity id="call_seq" name="Call Batch"><multiInstanceLoopCharacteristics isSequential="true"/></callActivity>
    <complexGateway id="gw_cx" name="Complex" default="f_cx_def"/>
    <eventBasedGateway id="gw_peb" name="Wait Both" eventGatewayType="Parallel" instantiate="true"/>
    <eventBasedGateway id="gw_eb" name="Wait One"/>
    <intermediateCatchEvent id="c1" name="Msg"><messageEventDefinition id="d1"/></intermediateCatchEvent>
    <intermediateCatchEvent id="c2" name="Timer"><timerEventDefinition id="d2"/></intermediateCatchEvent>
    <endEvent id="e" name="Done"/>
    <endEvent id="e_err" name="Failed"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="t_loop"/>
    <sequenceFlow id="f_cond" name="If needed" sourceRef="t_loop" targetRef="t_par"><conditionExpression xsi:type="tFormalExpression">needed</conditionExpression></sequenceFlow>
    <sequenceFlow id="f_def" sourceRef="t_loop" targetRef="t_seq"/>
    <sequenceFlow id="f2" sourceRef="t_par" targetRef="gw_cx"/>
    <sequenceFlow id="f3" sourceRef="t_seq" targetRef="gw_cx"/>
    <sequenceFlow id="f_cx_cond" name="Extra" sourceRef="gw_cx" targetRef="sub_comb"><conditionExpression>extra</conditionExpression></sequenceFlow>
    <sequenceFlow id="f_cx_def" sourceRef="gw_cx" targetRef="call_seq"/>
    <sequenceFlow id="f4" sourceRef="sub_comb" targetRef="t_comp"/>
    <sequenceFlow id="f5" sourceRef="t_comp" targetRef="gw_peb"/>
    <sequenceFlow id="f6" sourceRef="call_seq" targetRef="gw_eb"/>
    <sequenceFlow id="f7" sourceRef="gw_peb" targetRef="c1"/>
    <sequenceFlow id="f8" sourceRef="gw_peb" targetRef="c2"/>
    <sequenceFlow id="f9" sourceRef="gw_eb" targetRef="c1"/>
    <sequenceFlow id="f10" sourceRef="c1" targetRef="e"/>
    <sequenceFlow id="f11" sourceRef="c2" targetRef="e"/>
    <sequenceFlow id="f12" sourceRef="b_err" targetRef="e_err"/>
  </process>
</definitions>`);

const claimPage = argOf('page') ? resolve(argOf('page')) : buildPage('dev/fixtures/bpmn/claim.bpmn', 'bpmn-claim.html');
const complexPage = argOf('complex') ? resolve(argOf('complex')) : buildPage('dev/examples/example-bpmn-complex.bpmn', 'bpmn-complex.html');
const allTasksPage = buildPageFromPath(allTasksSrc, 'bpmn-all-tasks.html');
const allEventsPage = buildPageFromPath(allEventsSrc, 'bpmn-all-events.html');
const phase4Page = buildPageFromPath(phase4Src, 'bpmn-phase4.html');

const phase5Src = join(work, 'phase5-data.bpmn');
writeFileSync(phase5Src, `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs">
  <dataStore id="ds_sp" name="SharePoint"/>
  <dataStore id="ds_erp" name="ERP Database"/>
  <category id="cat_1"><categoryValue id="cv_approval" value="Approval Phase"/></category>
  <process id="p" name="Phase 5 Data &amp; Groups" isExecutable="false">
    <ioSpecification id="io_1">
      <dataInput id="din_order" name="Order Request"/>
      <dataOutput id="dout_inv" name="Invoice PDF"/>
      <inputSet id="is_1"><dataInputRefs>din_order</dataInputRefs></inputSet>
      <outputSet id="os_1"><dataOutputRefs>dout_inv</dataOutputRefs></outputSet>
    </ioSpecification>
    <startEvent id="s" name="Start"/>
    <userTask id="t_rev" name="Review Contract">
      <dataInputAssociation id="da_1"><sourceRef>din_order</sourceRef></dataInputAssociation>
      <dataInputAssociation id="da_2"><sourceRef>dsr_sp</sourceRef></dataInputAssociation>
      <dataOutputAssociation id="da_3"><targetRef>dor_contract</targetRef></dataOutputAssociation>
    </userTask>
    <serviceTask id="t_post" name="Post Invoice">
      <dataInputAssociation id="da_4"><sourceRef>dor_items</sourceRef></dataInputAssociation>
      <dataOutputAssociation id="da_5"><targetRef>dsr_erp</targetRef></dataOutputAssociation>
      <dataOutputAssociation id="da_6"><targetRef>dout_inv</targetRef></dataOutputAssociation>
    </serviceTask>
    <endEvent id="e" name="Done"/>
    <dataStoreReference id="dsr_sp" dataStoreRef="ds_sp"/>
    <dataStoreReference id="dsr_erp" dataStoreRef="ds_erp"/>
    <dataObject id="do_contract"/>
    <dataObjectReference id="dor_contract" name="Contract" dataObjectRef="do_contract"><dataState id="st_1" name="Signed"/></dataObjectReference>
    <dataObject id="do_items" isCollection="true"/>
    <dataObjectReference id="dor_items" name="Line Items" dataObjectRef="do_items"/>
    <group id="grp_approval" categoryValueRef="cv_approval"/>
    <association id="ga_1" sourceRef="grp_approval" targetRef="t_rev"/>
    <association id="ga_2" sourceRef="grp_approval" targetRef="t_post"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="t_rev"/>
    <sequenceFlow id="f2" sourceRef="t_rev" targetRef="t_post"/>
    <sequenceFlow id="f3" sourceRef="t_post" targetRef="e"/>
  </process>
</definitions>`);
const phase5Page = buildPageFromPath(phase5Src, 'bpmn-phase5.html');

const phase6Src = join(work, 'phase6-sublanes.bpmn');
writeFileSync(phase6Src, `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs">
  <collaboration id="c" name="Enterprise Operations">
    <participant id="pool_ops" name="Enterprise Ops" processRef="p"/>
  </collaboration>
  <process id="p" isExecutable="false">
    <laneSet id="ls">
      <lane id="lg_ops" name="Operations">
        <childLaneSet id="cls_ops">
          <lane id="l_in" name="Intake"><flowNodeRef>s</flowNodeRef><flowNodeRef>t_in</flowNodeRef></lane>
          <lane id="l_ful" name="Fulfillment"><flowNodeRef>t_ful</flowNodeRef></lane>
        </childLaneSet>
      </lane>
      <lane id="lg_fin" name="Finance">
        <childLaneSet id="cls_fin">
          <lane id="l_bill" name="Billing"><flowNodeRef>t_bill</flowNodeRef></lane>
          <lane id="l_col" name="Collections"><flowNodeRef>t_col</flowNodeRef></lane>
        </childLaneSet>
      </lane>
      <lane id="l_audit" name="Audit"><flowNodeRef>t_aud</flowNodeRef><flowNodeRef>e</flowNodeRef></lane>
    </laneSet>
    <startEvent id="s" name="Start"/>
    <userTask id="t_in" name="Log Request"/>
    <serviceTask id="t_ful" name="Ship Order"/>
    <serviceTask id="t_bill" name="Issue Invoice"/>
    <userTask id="t_col" name="Collect Payment"/>
    <manualTask id="t_aud" name="Audit Trail"/>
    <endEvent id="e" name="Done"/>
    <sequenceFlow id="f1" sourceRef="s" targetRef="t_in"/>
    <sequenceFlow id="f2" sourceRef="t_in" targetRef="t_ful"/>
    <sequenceFlow id="f3" sourceRef="t_ful" targetRef="t_bill"/>
    <sequenceFlow id="f4" sourceRef="t_bill" targetRef="t_col"/>
    <sequenceFlow id="f5" sourceRef="t_col" targetRef="t_aud"/>
    <sequenceFlow id="f6" sourceRef="t_aud" targetRef="e"/>
  </process>
</definitions>`);
const phase6Page = buildPageFromPath(phase6Src, 'bpmn-phase6.html');

const t = await launch(browser).catch((e) => {
  console.error('[ERROR]', e.message);
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
});

let code = 0;
try {
  const J = JSON.stringify;
  const count = (sel) => t.ev(`document.querySelectorAll(${J(sel)}).length`);
  const hasClass = (sel, cls) => t.ev(`!!document.querySelector(${J(sel)})?.classList.contains(${J(cls)})`);
  const attr = (sel, name) => t.ev(`document.querySelector(${J(sel)})?.getAttribute(${J(name)}) ?? null`);
  const checkNoErrors = (sec) => {
    t.check(`${sec}: zero console/page errors`, t.errors.length === 0, t.errors.join(' | '));
  };

  const inspectRender = () => t.ev(`(() => {
    const vis = (el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
    };
    const nodes = [...document.querySelectorAll('.bpmn-node[data-node-id]')];
    const tasks = [...document.querySelectorAll('.bpmn-task')];
    const attached = [...document.querySelectorAll('.bpmn-node.bpmn-attached[data-event-id]')];
    const lanes = [...document.querySelectorAll('.bpmn-lane')];
    const participants = [...document.querySelectorAll('.bpmn-participant[data-participant-id]')];
    const notes = [...document.querySelectorAll('.note[data-note-id]')];
    const lines = [...document.querySelectorAll('.edge-line[data-edge-id]')];
    const messages = lines.filter((p) => p.classList.contains('is-message'));
    return {
      surface: document.querySelectorAll('.bpmn-surface').length,
      poolHeader: document.querySelectorAll('.bpmn-pool-header').length,
      participants: participants.length,
      allParticipantsVis: participants.length > 0 && participants.every(vis),
      lanes: lanes.length,
      lanePills: document.querySelectorAll('.bpmn-pin .lane-pill').length,
      nodes: nodes.length,
      allNodesVis: nodes.length > 0 && nodes.every(vis),
      tasks: tasks.length,
      taskIcons: document.querySelectorAll('.bpmn-task-icon').length,
      gateways: document.querySelectorAll('.bpmn-node:not(.bpmn-task) svg.is-gateway').length,
      startEvents: document.querySelectorAll('.bpmn-node:not(.bpmn-task) svg.is-start').length,
      endEvents: document.querySelectorAll('.bpmn-node:not(.bpmn-task) svg.is-end').length,
      catchEvents: document.querySelectorAll('.bpmn-node:not(.bpmn-task) svg.is-catch').length,
      throwEvents: document.querySelectorAll('.bpmn-node:not(.bpmn-task) svg.is-throw').length,
      attached: attached.length,
      allAttachedVis: attached.length > 0 && attached.every(vis),
      notes: notes.length,
      allNotesVis: notes.every(vis),
      noteLeaders: document.querySelectorAll('.note-leader[data-note-id]').length,
      lines: lines.length,
      messages: messages.length,
      allLinesVis: lines.length > 0 && lines.every((p) => {
        const cs = getComputedStyle(p);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && p.getTotalLength() > 0;
      }),
    };
  })()`);

  // ---------------------------------------------------------------------------
  // 1. render
  // ---------------------------------------------------------------------------
  await t.section('render', async () => {
    await t.open(claimPage);
    const s = await inspectRender();
    t.check(
      'render (claim.bpmn): pool, closed pool, 3 lanes, tasks, gateways, events, notes, and arrows render visibly',
      s.surface === 1 && s.poolHeader === 1 && s.participants === 1 && s.allParticipantsVis
        && s.lanes === 3 && s.lanePills === 3
        && s.nodes === 17 && s.allNodesVis && s.tasks === 8 && s.taskIcons >= 5
        && s.gateways === 4 && s.startEvents === 1 && s.endEvents === 4
        && s.attached === 3 && s.allAttachedVis
        && s.notes === 1 && s.allNotesVis && s.noteLeaders === 1
        && s.lines === 23 && s.messages === 4 && s.allLinesVis,
      J(s)
    );
    checkNoErrors('render-claim');

    await t.open(complexPage);
    const c = await inspectRender();
    t.check(
      'render (example-bpmn-complex.bpmn): pool, 2 closed pools, 4 lanes, tasks, gateways, catch/throw/attached events, notes, and arrows render visibly',
      c.surface === 1 && c.poolHeader === 1 && c.participants === 2 && c.allParticipantsVis
        && c.lanes === 4 && c.lanePills === 4
        && c.nodes >= 20 && c.allNodesVis && c.tasks >= 10 && c.taskIcons >= 6
        && c.gateways >= 5 && c.startEvents >= 1 && c.endEvents >= 3 && c.catchEvents >= 2 && c.throwEvents >= 1
        && c.attached === 3 && c.allAttachedVis
        && c.notes === 1 && c.allNotesVis && c.noteLeaders === 1
        && c.lines >= 30 && c.messages === 6 && c.allLinesVis,
      J(c)
    );
    checkNoErrors('render-complex');

    await t.open(allEventsPage);
    const evSpec = await t.ev(`(() => {
      const triggers = ['terminate', 'signal', 'escalation', 'conditional', 'link', 'compensation', 'cancel', 'multiple', 'parallelMultiple'];
      const hasAll = triggers.every((k) => {
        const g = document.querySelector(\`svg[data-event="\${k}"] .bpmn-glyph\`);
        const r = g?.getBoundingClientRect();
        return !!g && r.width > 0 && r.height > 0;
      });
      const catchLinkFilled = document.querySelector('[data-node-id="c_link"] .bpmn-glyph')?.classList.contains('is-filled');
      const throwLinkFilled = document.querySelector('[data-node-id="th_link"] .bpmn-glyph')?.classList.contains('is-filled');
      const catchEscFilled = document.querySelector('[data-node-id="c_esc"] .bpmn-glyph')?.classList.contains('is-filled');
      const throwEscFilled = document.querySelector('[data-node-id="th_esc"] .bpmn-glyph')?.classList.contains('is-filled');
      const boundCancelFilled = document.querySelector('[data-event-id="b_cancel"] .bpmn-glyph')?.classList.contains('is-filled');
      const endCancelFilled = document.querySelector('[data-node-id="e_cancel"] .bpmn-glyph')?.classList.contains('is-filled');
      const termFilled = document.querySelector('[data-node-id="e_term"] .bpmn-glyph')?.classList.contains('is-filled');
      const condFilled = document.querySelector('[data-node-id="s_cond"] .bpmn-glyph')?.classList.contains('is-filled');
      const pmultFilled = document.querySelector('[data-node-id="s_pmult"] .bpmn-glyph')?.classList.contains('is-filled');
      const noticeHidden = document.getElementById('bpmn-notice')?.hidden === true;
      const ariaOk = document.querySelector('[data-node-id="s_pmult"]')?.getAttribute('aria-label')?.startsWith('Parallel multiple start event')
        && document.querySelector('[data-node-id="e_term"]')?.getAttribute('aria-label')?.startsWith('Terminate end event');
      return { hasAll, catchLinkFilled, throwLinkFilled, catchEscFilled, throwEscFilled,
        boundCancelFilled, endCancelFilled, termFilled, condFilled, pmultFilled, noticeHidden, ariaOk };
    })()`);
    t.check(
      'render (phase 3 events): all 9 new event glyphs render cleanly with catch=outline / throw,end=filled convention and zero unsupported notice',
      evSpec.hasAll && !evSpec.catchLinkFilled && evSpec.throwLinkFilled
        && !evSpec.catchEscFilled && evSpec.throwEscFilled
        && !evSpec.boundCancelFilled && evSpec.endCancelFilled
        && evSpec.termFilled && !evSpec.condFilled && !evSpec.pmultFilled
        && evSpec.noticeHidden && evSpec.ariaOk,
      J(evSpec)
    );
    checkNoErrors('render-all-events');

    await t.open(phase4Page);
    const p4Spec = await t.ev(`(() => {
      const box = (sel) => {
        const el = document.querySelector(sel);
        const r = el?.getBoundingClientRect();
        return r && r.width > 0 && r.height > 0 ? r : null;
      };
      const overlaps = (a, b) => !!a && !!b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      const cxMark = box('[data-node-id="gw_cx"] .is-complex');
      const pebCircles = document.querySelectorAll('[data-node-id="gw_peb"] circle').length;
      const pebPolys = document.querySelectorAll('[data-node-id="gw_peb"] polygon').length;
      const ebCircles = document.querySelectorAll('[data-node-id="gw_eb"] circle').length;
      const condMarks = document.querySelectorAll('.bpmn-cond-mark').length;
      const defMarks = document.querySelectorAll('.bpmn-default-mark').length;
      const subMarkers = document.querySelectorAll('[data-node-id="sub_comb"] .bpmn-markers .bpmn-marker').length;
      const callMarkers = document.querySelectorAll('[data-node-id="call_seq"] .bpmn-markers .bpmn-marker').length;
      const hasLoop = !!box('[data-node-id="t_loop"] .bpmn-loop-mark');
      const hasPar = !!box('[data-node-id="t_par"] .bpmn-mi-parallel-mark');
      const hasSeq = !!box('[data-node-id="t_seq"] .bpmn-mi-sequential-mark');
      const hasComp = !!box('[data-node-id="t_comp"] .bpmn-comp-mark');
      const hasSubComb = !!box('[data-node-id="sub_comb"] .bpmn-mi-parallel-mark')
        && !!box('[data-node-id="sub_comb"] .bpmn-comp-mark')
        && !!box('[data-node-id="sub_comb"] .bpmn-sub-mark');
      const subStrip = box('[data-node-id="sub_comb"] .bpmn-markers');
      const boundEv = box('[data-event-id="b_err"]');
      const noticeHidden = document.getElementById('bpmn-notice')?.hidden === true;
      return { cxMark: !!cxMark, pebCircles, pebPolys, ebCircles, condMarks, defMarks,
        subMarkers, callMarkers, hasLoop, hasPar, hasSeq, hasComp, hasSubComb,
        clearOfMarkers: !overlaps(subStrip, boundEv), noticeHidden };
    })()`);
    t.check(
      'render (phase 4 notations): complex, parallelEventBased, conditional diamond (omitted on gateway), and activity markers render cleanly',
      p4Spec.cxMark && p4Spec.pebCircles === 1 && p4Spec.pebPolys === 2 && p4Spec.ebCircles === 2
        && p4Spec.condMarks === 1 && p4Spec.defMarks === 2
        && p4Spec.subMarkers === 3 && p4Spec.callMarkers === 2
        && p4Spec.hasLoop && p4Spec.hasPar && p4Spec.hasSeq && p4Spec.hasComp && p4Spec.hasSubComb
        && p4Spec.clearOfMarkers && p4Spec.noticeHidden,
      J(p4Spec)
    );
    checkNoErrors('render-phase4');

    await t.open(phase5Page);
    const p5Spec = await t.ev(`(() => {
      const vis = (el) => {
        if (!el) return false;
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      };
      const items = [...document.querySelectorAll('.bpmn-data[data-data-id]')];
      const stores = [...document.querySelectorAll('.bpmn-data.type-dataStore')];
      const objs = [...document.querySelectorAll('.bpmn-data.type-dataObject')];
      const ins = [...document.querySelectorAll('.bpmn-data.type-dataInput')];
      const outs = [...document.querySelectorAll('.bpmn-data.type-dataOutput')];
      const colls = [...document.querySelectorAll('.bpmn-data-coll')];
      const links = [...document.querySelectorAll('.bpmn-data-link[data-data-link-id]')];
      const group = document.querySelector('.bpmn-group[data-group-id="grp_approval"]');
      const groupRect = group?.querySelector('.bpmn-group-rect');
      const groupLabel = group?.querySelector('.bpmn-group-label');
      const inGlyph = document.querySelector('.bpmn-data.type-dataInput .bpmn-glyph');
      const outGlyph = document.querySelector('.bpmn-data.type-dataOutput .bpmn-glyph');
      const contractLbl = document.querySelector('.bpmn-label[data-label-id="dor_contract"]')?.textContent?.trim();
      const gLayerZ = parseInt(getComputedStyle(document.querySelector('.bpmn-layer.is-groups')).zIndex || '0', 10);
      const linesZ = parseInt(getComputedStyle(document.querySelector('.bpmn-lines')).zIndex || '0', 10);
      const nodeZ = parseInt(getComputedStyle(document.querySelector('.bpmn-node')).zIndex || '0', 10);
      const groupPtr = group ? getComputedStyle(group).pointerEvents : '';
      return {
        itemCount: items.length,
        allItemsVis: items.length === 6 && items.every(vis),
        stores: stores.length,
        objs: objs.length,
        ins: ins.length,
        outs: outs.length,
        colls: colls.length,
        inOutline: !!inGlyph && !inGlyph.classList.contains('is-filled'),
        outFilled: !!outGlyph && outGlyph.classList.contains('is-filled'),
        contractLbl,
        linksCount: links.length,
        allLinksVis: links.length === 6 && links.every((p) => p.getTotalLength() > 0 && getComputedStyle(p).strokeDasharray !== 'none'),
        groupVis: vis(group) && vis(groupRect) && vis(groupLabel),
        groupText: groupLabel?.textContent?.trim(),
        groupDash: groupRect ? getComputedStyle(groupRect).strokeDasharray : '',
        groupBehind: gLayerZ < linesZ && gLayerZ < nodeZ && groupPtr === 'none',
        noticeHidden: document.getElementById('bpmn-notice')?.hidden === true,
      };
    })()`);
    t.check(
      'render (phase 5 data & groups): data stores, objects with state & collection, inputs/outputs, dotted data links, and dashed group render behind nodes with zero unsupported notice',
      p5Spec.allItemsVis && p5Spec.stores === 2 && p5Spec.objs === 2 && p5Spec.ins === 1 && p5Spec.outs === 1
        && p5Spec.colls === 1 && p5Spec.inOutline && p5Spec.outFilled
        && p5Spec.contractLbl === 'Contract [Signed]'
        && p5Spec.allLinksVis && p5Spec.groupVis && p5Spec.groupText === 'Approval Phase'
        && p5Spec.groupDash !== 'none' && p5Spec.groupBehind && p5Spec.noticeHidden,
      J(p5Spec)
    );
    checkNoErrors('render-phase5');

    await t.open(phase6Page);
    const p6Spec = await t.ev(`(() => {
      const vis = (el) => {
        if (!el) return false;
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      };
      const poolHead = document.querySelector('.bpmn-pool-header:not(.is-group)');
      const groups = [...document.querySelectorAll('.bpmn-pool-header.is-group')];
      const pills = [...document.querySelectorAll('.bpmn-pin .lane-pill')];
      const auditPill = document.querySelector('.bpmn-pin[data-lane-id="l_audit"] .lane-pill')?.getBoundingClientRect();
      const intakePill = document.querySelector('.bpmn-pin[data-lane-id="l_in"] .lane-pill')?.getBoundingClientRect();
      const opsHead = document.querySelector('.bpmn-pool-header[data-lane-group-id="lg_ops"]')?.getBoundingClientRect();
      const finHead = document.querySelector('.bpmn-pool-header[data-lane-group-id="lg_fin"]')?.getBoundingClientRect();
      const poolRect = poolHead?.getBoundingClientRect();
      return {
        poolVis: vis(poolHead),
        groupCount: groups.length,
        allGroupsVis: groups.length === 2 && groups.every(vis),
        laneCount: document.querySelectorAll('.bpmn-lane').length,
        pillCount: pills.length,
        opsRightOfPool: !!opsHead && !!poolRect && Math.abs(opsHead.left - poolRect.right) <= 2,
        finBelowOps: !!opsHead && !!finHead && finHead.top >= opsHead.bottom - 2,
        intakeRightOfOps: !!intakePill && !!opsHead && intakePill.left >= opsHead.right - 1,
        auditRightOfPool: !!auditPill && !!poolRect && !!intakePill && auditPill.left >= poolRect.right - 1 && auditPill.left < intakePill.left - 10,
        noticeHidden: document.getElementById('bpmn-notice')?.hidden === true,
      };
    })()`);
    t.check(
      'render (phase 6 nested sub-lanes): pool header, 2 parent group headers, and mixed-depth leaf pills render cleanly with zero unsupported notice',
      p6Spec.poolVis && p6Spec.groupCount === 2 && p6Spec.allGroupsVis && p6Spec.laneCount === 5
        && p6Spec.pillCount === 5 && p6Spec.opsRightOfPool && p6Spec.finBelowOps
        && p6Spec.intakeRightOfOps && p6Spec.auditRightOfPool && p6Spec.noticeHidden,
      J(p6Spec)
    );
    checkNoErrors('render-phase6');
  });

  // ---------------------------------------------------------------------------
  // 2. display
  // ---------------------------------------------------------------------------
  await t.section('display', async () => {
    await t.open(claimPage);

    t.check(
      'display: horizontal LR only (#btn-direction removed, dir-lr active)',
      (await count('#btn-direction')) === 0
        && (await hasClass('#bpmn-canvas', 'dir-lr'))
        && !(await hasClass('#bpmn-canvas', 'dir-tb'))
    );

    // Lane hover: moving pointer onto lane 2 lights up .lane-hover on both .bpmn-lane and .bpmn-pin
    const laneCenter = await t.ev(`(() => {
      const r = document.querySelectorAll('.bpmn-lane')[1].getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await t.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: laneCenter.x, y: laneCenter.y });
    await sleep(80);
    const hoverState = await t.ev(`({
      laneHover: document.querySelectorAll('.bpmn-lane')[1]?.classList.contains('lane-hover'),
      pinHover: document.querySelectorAll('.bpmn-pin')[1]?.classList.contains('lane-hover'),
    })`);
    t.check('display: hovering a lane activates .lane-hover on both .bpmn-lane and .bpmn-pin', hoverState.laneHover && hoverState.pinHover, J(hoverState));

    // Floating headers when zoomed in and panned right on complexPage
    await t.open(complexPage);
    for (let i = 0; i < 9; i++) {
      await t.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 300, y: 450, deltaX: 0, deltaY: -120, modifiers: 2 });
    }
    await sleep(160);
    await t.dragTo(900, 500, 350, 500);
    await t.settle();
    const panned = await t.ev(`(() => {
      const m = new DOMMatrix(getComputedStyle(document.getElementById('stage')).transform);
      const head = document.querySelector('.bpmn-pool-header')?.getBoundingClientRect();
      const pills = [...document.querySelectorAll('.bpmn-pin .lane-pill')].map((p) => p.getBoundingClientRect());
      const parts = [...document.querySelectorAll('.bpmn-participant .bpmn-pool-name')].map((n) => ({
        name: n.getBoundingClientRect(),
        bar: n.closest('.bpmn-participant').getBoundingClientRect(),
      }));
      return {
        scale: m.a,
        panX: m.e,
        headLeft: head?.left ?? -1,
        headRight: head?.right ?? -1,
        pillsLeft: pills.map((p) => Math.round(p.left)),
        noOverlap: pills.every((p) => head && p.left >= head.right - 1 && p.left < 160),
        partsVisible: parts.every(({ name, bar }) => {
          const visL = Math.max(0, bar.left), visR = Math.min(window.innerWidth, bar.right);
          return visR <= visL || (name.left >= visL - 1 && name.right <= visR + 1);
        }),
      };
    })()`);
    t.check(
      'display: zoomed + panned right keeps parent pool header pinned at viewport left without overlapping lane pills, and keeps closed-pool names in view',
      panned.scale >= 1.2 && panned.headLeft >= -2 && panned.headLeft <= 2 && panned.noOverlap && panned.partsVisible,
      J(panned)
    );

    // Floating nested sub-lane headers + mixed-depth leaf pills when zoomed in and panned right
    await t.open(phase6Page);
    for (let i = 0; i < 9; i++) {
      await t.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 450, deltaX: 0, deltaY: -120, modifiers: 2 });
    }
    await sleep(160);
    await t.dragTo(1000, 500, 350, 500);
    await t.settle();
    const p6Pan = await t.ev(`(() => {
      const m = new DOMMatrix(getComputedStyle(document.getElementById('stage')).transform);
      const poolHead = document.querySelector('.bpmn-pool-header:not(.is-group)')?.getBoundingClientRect();
      const opsHead = document.querySelector('.bpmn-pool-header[data-lane-group-id="lg_ops"]')?.getBoundingClientRect();
      const nestedPills = ['l_in', 'l_ful', 'l_bill', 'l_col'].map((id) =>
        document.querySelector(\`.bpmn-pin[data-lane-id="\${id}"] .lane-pill\`)?.getBoundingClientRect());
      const auditPill = document.querySelector('.bpmn-pin[data-lane-id="l_audit"] .lane-pill')?.getBoundingClientRect();
      return {
        scale: m.a,
        poolLeft: poolHead?.left ?? -1,
        opsLeft: opsHead?.left ?? -1,
        poolRight: poolHead?.right ?? -1,
        opsRight: opsHead?.right ?? -1,
        nestedClear: nestedPills.every((p) => p && opsHead && p.left >= opsHead.right - 1 && p.left < opsHead.right + 80),
        auditClear: !!auditPill && !!poolHead && !!opsHead && auditPill.left >= poolHead.right - 1 && auditPill.left < opsHead.right,
      };
    })()`);
    t.check(
      'display (phase 6 nested sub-lanes): zoomed + panned right floats pool + parent lane headers together without overlapping nested or unnested pills',
      p6Pan.scale >= 1.2 && p6Pan.poolLeft >= -2 && p6Pan.poolLeft <= 2
        && Math.abs(p6Pan.opsLeft - p6Pan.poolRight) <= p6Pan.scale + 1 && p6Pan.nestedClear && p6Pan.auditClear,
      J(p6Pan)
    );

    await t.open(claimPage);

    const icons0 = await count('.bpmn-task-icon');
    await t.clickOn('#btn-task-icons');
    await t.leaveDisplay();
    await t.settle();
    t.check(
      'display: Task icons (#btn-task-icons) hides .bpmn-task-icon',
      icons0 >= 5 && (await count('.bpmn-task-icon')) === 0 && (await attr('#btn-task-icons', 'aria-pressed')) === 'false',
      `icons0=${icons0}`
    );
    await t.clickOn('#btn-task-icons');
    await t.leaveDisplay();
    await t.settle();
    t.check(
      'display: clicking Task icons again restores .bpmn-task-icon',
      (await count('.bpmn-task-icon')) === icons0 && (await attr('#btn-task-icons', 'aria-pressed')) === 'true'
    );

    const notes0 = await count('.note');
    await t.clickOn('#btn-notes');
    await t.leaveDisplay();
    await t.settle();
    t.check(
      'display: Notes (#btn-notes) hides .note cards and leaders',
      notes0 === 1 && (await count('.note')) === 0 && (await count('.note-leader')) === 0
        && (await attr('#btn-notes', 'aria-pressed')) === 'false'
    );
    await t.clickOn('#btn-notes');
    await t.leaveDisplay();
    await t.settle();
    t.check(
      'display: clicking Notes again restores .note cards and leaders',
      (await count('.note')) === 1 && (await count('.note-leader')) === 1
        && (await attr('#btn-notes', 'aria-pressed')) === 'true'
    );

    t.check(
      'display: Lane colours (#btn-lane-colors) starts enabled',
      !(await hasClass('#bpmn-canvas', 'no-colors')) && (await attr('#btn-lane-colors', 'aria-pressed')) === 'true'
    );
    await t.clickOn('#btn-lane-colors');
    await t.leaveDisplay();
    await t.settle();
    t.check(
      'display: Lane colours (#btn-lane-colors) toggles .no-colors on',
      (await hasClass('#bpmn-canvas', 'no-colors')) && (await attr('#btn-lane-colors', 'aria-pressed')) === 'false'
    );
    await t.clickOn('#btn-lane-colors');
    await t.leaveDisplay();
    await t.settle();
    t.check(
      'display: clicking Lane colours again removes .no-colors',
      !(await hasClass('#bpmn-canvas', 'no-colors')) && (await attr('#btn-lane-colors', 'aria-pressed')) === 'true'
    );

    await t.open(allTasksPage);
    const taskSpec = await t.ev(`(() => {
      const types = ['userTask', 'serviceTask', 'manualTask', 'sendTask', 'receiveTask', 'scriptTask', 'businessRuleTask'];
      const hasIcon = types.every((tp) => !!document.querySelector(\`.bpmn-task.type-\${tp} .bpmn-task-icon svg\`));
      const sendFill = document.querySelector('.bpmn-task.type-sendTask .bpmn-task-icon svg')?.getAttribute('fill');
      const recvFill = document.querySelector('.bpmn-task.type-receiveTask .bpmn-task-icon svg')?.getAttribute('fill');
      const plainRing = getComputedStyle(document.querySelector('.bpmn-task.type-task')).getPropertyValue('--ring-w').trim();
      const callRing = getComputedStyle(document.querySelector('.bpmn-task.type-callActivity')).getPropertyValue('--ring-w').trim();
      const callSubMark = !!document.querySelector('.bpmn-task.type-callActivity .bpmn-sub-mark');
      return { icons: document.querySelectorAll('.bpmn-task-icon').length, subMarks: document.querySelectorAll('.bpmn-sub-mark').length,
        hasIcon, sendFill, recvFill, plainRing, callRing, callSubMark };
    })()`);
    t.check(
      'display (all task types): 7 corner icons render (send filled vs receive outline), callActivity has thick ring and [+] mark',
      taskSpec.icons === 7 && taskSpec.subMarks === 2 && taskSpec.hasIcon
        && taskSpec.sendFill === 'currentColor' && taskSpec.recvFill === 'none'
        && parseFloat(taskSpec.callRing) > parseFloat(taskSpec.plainRing) && taskSpec.callSubMark,
      J(taskSpec)
    );
    await t.clickOn('#btn-task-icons');
    await t.leaveDisplay();
    await t.settle();
    t.check(
      'display (all task types): #btn-task-icons hides all 7 task icons while keeping [+] marks',
      (await count('.bpmn-task-icon')) === 0 && (await count('.bpmn-sub-mark')) === 2
    );
    await t.clickOn('#btn-task-icons');
    await t.leaveDisplay();
    await t.settle();
    t.check(
      'display (all task types): clicking #btn-task-icons again restores all 7 task icons',
      (await count('.bpmn-task-icon')) === 7
    );

    checkNoErrors('display');
  });

  // ---------------------------------------------------------------------------
  // 3. export
  // ---------------------------------------------------------------------------
  await t.section('export', async () => {
    const dlDir = mkdtempSync(join(work, 'dl_'));
    await t.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir });
    await t.open(claimPage);

    await t.clickOn('#btn-more');
    const menuItem = await t.ev(`(() => {
      const btn = document.querySelector('#more-menu [data-export="bpmn"]');
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      return { hidden: btn.hidden, w: r.width, h: r.height, text: (btn.textContent || '').trim() };
    })()`);
    t.check(
      'export: #more-menu shows [data-export="bpmn"]',
      !!menuItem && !menuItem.hidden && menuItem.w > 0 && menuItem.h > 0 && /bpmn/i.test(menuItem.text),
      J(menuItem)
    );

    await t.clickOn('#more-menu [data-export="bpmn"]');
    let exportedFile = null;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline && !exportedFile) {
      const names = readdirSync(dlDir);
      const inFlight = names.some((n) => n.endsWith('.crdownload') || n.endsWith('.tmp'));
      const fresh = names.find((n) => n.endsWith('.bpmn'));
      if (fresh && !inFlight) {
        const full = join(dlDir, fresh);
        const size = statSync(full).size;
        if (size > 0) {
          await sleep(80);
          if (existsSync(full) && statSync(full).size === size) exportedFile = full;
        }
      }
      if (!exportedFile) await sleep(50);
    }
    const xml = exportedFile ? readFileSync(exportedFile, 'utf8') : '';
    t.check(
      'export: clicking [data-export="bpmn"] downloads valid BPMN 2.0 XML with BPMNDI diagram',
      !!exportedFile
        && xml.includes('<definitions')
        && xml.includes('http://www.omg.org/spec/BPMN/20100524/MODEL')
        && xml.includes('<bpmndi:BPMNDiagram')
        && xml.includes('<bpmndi:BPMNShape')
        && xml.includes('<bpmndi:BPMNEdge'),
      exportedFile ? `len=${xml.length}` : 'no .bpmn download'
    );

    checkNoErrors('export');
  });

  // ---------------------------------------------------------------------------
  // 4. theme
  // ---------------------------------------------------------------------------
  await t.section('theme', async () => {
    await t.open(claimPage);
    const lightBg = await t.ev(`getComputedStyle(document.getElementById('viewport')).backgroundColor`);
    t.check('theme: starts in light mode', (await t.ev(`document.documentElement.getAttribute('data-theme')`)) !== 'dark');

    await t.clickOn('#btn-more');
    await t.clickOn('#more-menu [data-more="theme"]');
    await t.waitFor(`document.documentElement.getAttribute('data-theme') === 'dark'`);
    await t.settle();
    const darkState = await t.ev(`({
      theme: document.documentElement.getAttribute('data-theme'),
      bg: getComputedStyle(document.getElementById('viewport')).backgroundColor,
      nodes: document.querySelectorAll('.bpmn-node[data-node-id]').length,
      lines: document.querySelectorAll('.edge-line[data-edge-id]').length,
    })`);
    t.check(
      'theme: toggling dark mode updates data-theme, viewport background, and keeps diagram rendered',
      darkState.theme === 'dark' && darkState.bg !== lightBg && darkState.nodes === 17 && darkState.lines === 23,
      `${lightBg} -> ${J(darkState)}`
    );

    await t.clickOn('#btn-more');
    await t.clickOn('#more-menu [data-more="theme"]');
    await t.waitFor(`document.documentElement.getAttribute('data-theme') === 'light'`);
    await t.settle();
    t.check(
      'theme: toggling back restores light mode and background',
      (await t.ev(`document.documentElement.getAttribute('data-theme')`)) === 'light'
        && (await t.ev(`getComputedStyle(document.getElementById('viewport')).backgroundColor`)) === lightBg
    );

    checkNoErrors('theme');
  });

  // ---------------------------------------------------------------------------
  // 5. read-only
  // ---------------------------------------------------------------------------
  await t.section('read-only', async () => {
    await t.open(claimPage);

    const ro = await t.ev(`({
      bodyReadOnly: document.body.classList.contains('read-only'),
      status: (document.getElementById('save-status')?.textContent || '').trim(),
      hiddenControls: ['#btn-delete-selection', '#btn-save', '#btn-undo', '#btn-redo', '#btn-auto-tidy', '.dock-sep', '#btn-import-mermaid']
        .every((sel) => [...document.querySelectorAll(sel)].every((el) => el.getClientRects().length === 0)),
      editHandles: document.querySelectorAll('.port, .resize-handle, .edge-handle, .lane-resize').length,
      titleEditable: document.getElementById('chart-title')?.getAttribute('contenteditable'),
    })`);
    t.check(
      'read-only: body.read-only active, View only badge shown, edit controls and delete button hidden, zero edit handles',
      ro.bodyReadOnly && ro.status === 'View only' && ro.hiddenControls && ro.editHandles === 0 && ro.titleEditable === 'false',
      J(ro)
    );

    await t.clickOn('.bpmn-task');
    await t.settle();
    await t.clickOn('#chart-title', { count: 2 });
    await t.settle();
    const afterClick = await t.ev(`({
      selected: document.querySelectorAll('.selected').length,
      deleteVis: document.getElementById('btn-delete-selection')?.getClientRects().length || 0,
      titleEditable: document.getElementById('chart-title')?.getAttribute('contenteditable'),
    })`);
    t.check(
      'read-only: clicking a task and double-clicking title do not select, show Delete, or enable editing',
      afterClick.selected === 0 && afterClick.deleteVis === 0 && afterClick.titleEditable === 'false',
      J(afterClick)
    );

    checkNoErrors('read-only');
  });
} catch (e) {
  console.error('[ERROR]', e.stack || e.message);
  code = 1;
} finally {
  await t.close();
  rmSync(work, { recursive: true, force: true });
}
process.exit(code || t.finish());
