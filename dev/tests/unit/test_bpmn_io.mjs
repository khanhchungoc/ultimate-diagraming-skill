// Unit cases for the BPMN reader (assets/types/bpmn/io.js via scripts/bpmn_io.mjs) and audit (scripts/audit_bpmn.py).
// Usage: node dev/tests/unit/test_bpmn_io.mjs [-v|--verbose]
// Exit codes: 0 all passed, 2 a case failed.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BPMN_MAX_BYTES, BPMN_MODEL_NS, BpmnError, readBpmn } from '../../../scripts/bpmn_io.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const FIXTURES = join(ROOT, 'dev', 'fixtures', 'bpmn');
const PYTHON = process.platform === 'win32' ? 'python' : 'python3';
const VERBOSE = process.argv.includes('-v') || process.argv.includes('--verbose');

const utf16leBom = (str) => Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(str, 'utf16le')]);
const utf16beBom = (str) => Buffer.from('\ufeff' + str, 'utf16le').swap16();

const OK = '<startEvent id="s"/><task id="t" name="Do"/><endEvent id="e"/>'
  + '<sequenceFlow id="f1" sourceRef="s" targetRef="t"/><sequenceFlow id="f2" sourceRef="t" targetRef="e"/>';
const doc = (process = OK, extra = '') => `<definitions xmlns="${BPMN_MODEL_NS}"><process id="p">${process}</process>${extra}</definitions>`;
const pooled = (messages) => doc(OK, `<collaboration id="c"><participant id="main" name="Us" processRef="p"/><participant id="other" name="Them"/>${messages}</collaboration>`);
const flow = (fid, a, b, extra = '') => `<sequenceFlow id="${fid}" sourceRef="${a}" targetRef="${b}" ${extra}/>`;

const BOMB = '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;">]><d>&b;</d>';

const ERRORS = [
  ['doctype utf-8', Buffer.from(BOMB, 'utf8'), 'DOCTYPE'],
  ['doctype utf-16', utf16leBom(BOMB), 'DOCTYPE'],
  ['doctype utf-16 big endian', utf16beBom(BOMB), 'DOCTYPE'],
  ['doctype as str', BOMB, 'DOCTYPE'],
  ['too large', Buffer.alloc(BPMN_MAX_BYTES + 1, 0x20), 'over 5 MB'],
  ['bad xml with line', '<definitions>\n<process>\n</definitions>', 'line 3'],
  ['unknown encoding', Buffer.from('<?xml version="1.0" encoding="nope"?><a/>', 'utf8'), 'Bad XML'],
  ['wrong root', '<svg/>', 'Not a BPMN 2.0 file'],
  ['wrong namespace', '<definitions xmlns="urn:x"/>', 'Not a BPMN 2.0 file'],
  ['deep nesting', doc('<subProcess id="x">'.repeat(20000) + '</subProcess>'.repeat(20000)), "Duplicate id 'x'"],
  ['no flow nodes', doc(''), 'no flow nodes'],
  ['missing id', doc(OK + '<task name="x"/>'), '<task> on line 1 has no id'],
  ['duplicate id', doc(OK + '<task id="t"/>'), "Duplicate id 't'"],
  ['unknown sequence ref', doc(OK + flow('x', 't', 'ghost')), "unknown targetRef 'ghost'"],
  ['unknown message ref', pooled('<messageFlow id="m" sourceRef="ghost" targetRef="t"/>'), "unknown sourceRef 'ghost'"],
  ['unknown host', doc(OK + '<boundaryEvent id="b" attachedToRef="ghost"/>'), "unknown step 'ghost'"],
  ['host not a task', doc(OK + '<boundaryEvent id="b" attachedToRef="s"/>'), 'not a task or subprocess'],
  ['attached event with incoming', doc(OK + '<boundaryEvent id="b" attachedToRef="t"/>' + flow('x', 't', 'b')), 'cannot have an incoming'],
  ['start with incoming', doc(OK + flow('x', 't', 's')), "Start event 's'"],
  ['end with outgoing', doc(OK + flow('x', 'e', 't')), "End event 'e'"],
  ['message within main pool', pooled('<messageFlow id="m" sourceRef="t" targetRef="main"/>'), 'inside one pool'],
  ['message within closed pool', pooled('<messageFlow id="m" sourceRef="other" targetRef="other"/>'), 'inside one pool'],
  ['all errors are collected', doc(OK + flow('x', 't', 'g1') + flow('y', 'g2', 't')), 'g2'],
];

const GATE = '<exclusiveGateway id="g" default="d"/><endEvent id="e2"/>';
const WARNINGS = [
  ['clean', doc(), null],
  ['no start', doc('<task id="t" name="Do"/><endEvent id="e"/>' + flow('f', 't', 'e')), 'no start event'],
  ['no end', doc('<startEvent id="s"/><task id="t" name="Do"/>' + flow('f', 's', 't')), 'no end event'],
  ['unreachable and dead end', doc(OK + '<task id="u" name="Lost"/>'), "'u' cannot be reached"],
  ['dead end', doc(OK + '<task id="u" name="Lost"/>'), "'u' has no outgoing"],
  ['attached event without flow', doc(OK + '<boundaryEvent id="b" attachedToRef="t"/>'), "'b' has no outgoing"],
  ['unlabelled branch', doc(OK + GATE + flow('a', 't', 'g') + flow('d', 'g', 'e') + flow('n', 'g', 'e2')), "Branch 'n'"],
  ['default flow not outgoing', doc(OK + GATE), "Default flow 'd'"],
  ['blank task label', doc(OK.replace('name="Do"', '')), "'t' has no label"],
  ['long task label', doc(OK.replace('name="Do"', 'name="a b c d e f g h"')), 'over 7 words'],
  ['event gateway to task', doc(OK + '<eventBasedGateway id="g"/>' + flow('x', 'g', 't')), 'must lead to catch events'],
  ['too many steps', doc(OK + Array.from({ length: 31 }, (_, i) => `<task id="n${i}" name="N"/>`).join('')), 'over 30'],
  ['too many lanes', doc('<laneSet>' + Array.from({ length: 7 }, (_, i) => `<lane id="l${i}"/>`).join('') + '</laneSet>' + OK), 'over 6'],
  ['node in two lanes', doc('<laneSet><lane id="a"><flowNodeRef>t</flowNodeRef></lane><lane id="b"><flowNodeRef>t</flowNodeRef></lane></laneSet>' + OK), 'two lanes'],
  ['node in no lane', doc('<laneSet><lane id="a"/></laneSet>' + OK), 'is in no lane'],
];

function auditBatch(models) {
  const code = `import json, sys\nsys.path.insert(0, ${JSON.stringify(join(ROOT, 'scripts'))})\nfrom audit_bpmn import BpmnAudit\nprint(json.dumps([BpmnAudit(d).verify_collisions() for d in json.load(sys.stdin)]))`;
  return JSON.parse(execFileSync(PYTHON, ['-c', code], { input: JSON.stringify(models), encoding: 'utf8', maxBuffer: 1 << 28 }));
}

function readSafe(input) {
  try {
    return { ok: true, ...readBpmn(input), errors: [] };
  } catch (err) {
    if (!(err instanceof BpmnError)) throw err;
    return { ok: false, data: null, infos: [], warnings: [], errors: err.message.split(/\r?\n/) };
  }
}

const claimRaw = readFileSync(join(FIXTURES, 'claim.bpmn'));
const foreignRaw = readFileSync(join(FIXTURES, 'foreign.bpmn'));
const errReads = ERRORS.map(([, text]) => readSafe(text));
const warnReads = WARNINGS.map(([, text]) => readSafe(text));
const claimRes = readSafe(claimRaw);
const foreignRes = readSafe(foreignRaw);

const toAudit = [];
for (const r of [...errReads, ...warnReads, claimRes, foreignRes]) {
  if (r.ok) { r._auditIdx = toAudit.length; toAudit.push(r.data); }
}
const reports = auditBatch(toAudit);
const outcomeOf = (r) => {
  if (!r.ok) return { data: null, warnings: [], errors: r.errors };
  const rep = reports[r._auditIdx];
  return { data: r.data, warnings: [...r.warnings, ...rep.budget_warnings], errors: rep.issues };
};

let total = 0;
let failed = 0;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (name, ok, detail = '') => {
  total++;
  if (!ok) failed++;
  if (!ok || VERBOSE) {
    const tail = ok || detail === '' ? '' : ` - ${(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 600)}`;
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${tail}`);
  }
};

ERRORS.forEach(([name, , expect], i) => {
  const { errors } = outcomeOf(errReads[i]);
  check(`error: ${name}`, errors.some((e) => e.includes(expect)), errors);
});
WARNINGS.forEach(([name, , expect], i) => {
  const { warnings, errors } = outcomeOf(warnReads[i]);
  const ok = expect === null ? warnings.length === 0 : warnings.some((w) => w.includes(expect));
  check(`warning: ${name}`, ok && errors.length === 0, { warnings, errors });
});

// claim.bpmn: the full model
{
  const { data, warnings, errors } = outcomeOf(claimRes);
  check('claim: no errors or warnings', errors.length === 0 && warnings.length === 0, { errors, warnings });
  const nodes = Object.fromEntries(data.nodes.map((n) => [n.id, n]));
  const events = Object.fromEntries(data.events.map((e) => [e.id, e]));
  const edges = Object.fromEntries(data.edges.map((e) => [e.id, e]));
  check('claim: header', eq([data.title, data.direction, data.pool], ['Insurance Claim Handling', 'LR', { id: 'insurer', name: 'Insurer' }]));
  check('claim: participants and lanes', eq(data.participants, [{ id: 'customer', name: 'Customer' }])
    && eq(data.lanes.map((l) => l.name), ['Claim Handler', 'Assessor', 'Finance']), data.lanes);
  check('claim: node types', eq(['received', 'register', 'complete', 'split', 'fraud', 'reject', 'pay', 'escalate'].map((i) => nodes[i].type),
    ['start', 'userTask', 'exclusive', 'parallel', 'serviceTask', 'manualTask', 'subprocess', 'task']));
  check('claim: node lanes and event', eq([nodes.fraud.laneId, nodes.received.event], ['finance', 'message']));
  check('claim: attached events', eq(events.overdue, { id: 'overdue', host: 'assess', event: 'timer', interrupting: true, label: '3 days' })
    && events.reminder.interrupting === false, events);
  check('claim: edges', edges.f_missing.default === true && !('default' in edges.f_complete)
    && edges.f14.from === 'overdue', edges.f_missing);
  check('claim: messages both ways', eq(data.messages.map((m) => [m.from, m.to]),
    [['customer', 'received'], ['ask_docs', 'customer'], ['customer', 'withdrawn'], ['notify', 'customer']]));
  check('claim: note', eq(data.notes, [{ id: 'sla', text: 'Target: decision within 10 working days.', targets: ['decide'] }]), data.notes);
  check('claim: nothing unsupported, file order', eq(data.unsupported, []) && eq(Object.keys(nodes).slice(0, 3), ['received', 'register', 'complete']));
  check('claim: deterministic', JSON.stringify(data) === JSON.stringify(readBpmn(claimRaw).data));
  const prefixed = claimRaw.toString('utf8')
    .replace('xmlns="', 'xmlns:x="').replaceAll('</', '\0').replaceAll('<', '<x:').replaceAll('\0', '</x:').replace('<x:?xml', '<?xml');
  check('prefix independence', eq(readBpmn(prefixed).data, data));
  check('utf-16 input', eq(readBpmn(utf16leBom(claimRaw.toString('utf8').replace('UTF-8', 'UTF-16'))).data, data));
}

// foreign.bpmn: expanded subprocess + data objects parsed cleanly
{
  const { data, infos, warnings } = foreignRes;
  const rep = reports[foreignRes._auditIdx];
  const sub = data.nodes.find((n) => n.id === 'Sub_1');
  check('foreign: no errors and zero mapping warnings', !rep.issues.length && warnings.length === 0, { rep, warnings });
  check('foreign: unsupported list empty', eq(data.unsupported, []), data.unsupported);
  check('foreign: data object and association parsed', eq(data.dataItems, [{ id: 'DataRef_1', kind: 'dataObject', label: 'Invoice' }])
    && eq(data.dataLinks, [{ id: 'DOA_1', from: 'Script_1', to: 'DataRef_1' }]), { items: data.dataItems, links: data.dataLinks });
  check('foreign: title, label, single lane', data.title === 'Order fulfilment' && !('pool' in data)
    && eq(data.lanes, [{ id: 'Process_1', name: 'Order fulfilment' }])
    && data.nodes[1].label === 'Compute totals' && data.nodes[0].event === 'signal', data);
  check('foreign: subprocess expanded with inner steps', eq(data.nodes.map((n) => n.id), ['Start_1', 'Script_1', 'Sub_1', 'End_1'])
    && data.edges.length === 3 && sub?.expanded === true
    && eq(sub.inner?.nodes.map((n) => n.id), ['SubStart', 'SubTask']) && sub.inner?.edges.length === 1, sub);
  check('foreign: infos', infos.some((i) => i.includes('positions')) && infos.some((i) => i.includes('2 documentation')), infos);
}

// Other mappings
{
  const two = doc(OK, '<process id="q" name="Partner"><task id="qt"/></process>'
    + '<collaboration id="c"><participant id="a" processRef="p"/><participant id="b" name="Partner" processRef="q"/>'
    + '<messageFlow id="m" sourceRef="t" targetRef="qt"/></collaboration>');
  let res = readBpmn(two).data;
  check('second open pool in collaboration parsed into extraPools', res.pool.id === 'a'
    && eq(res.participants, [])
    && res.extraPools?.length === 1
    && eq(res.extraPools[0].pool, { id: 'b', name: 'Partner', processId: 'q' })
    && res.extraPools[0].nodes[0].id === 'qt'
    && res.messages[0].to === 'qt'
    && eq(res.unsupported, []), res);

  res = readBpmn(doc(OK, '<process id="q"><task id="qt"/></process>')).data;
  check('second process without collaboration', eq(res.participants, [{ id: 'q', name: '' }]), res);

  const inner = OK.replace('<task id="t" name="Do"/>', '<transaction id="t" name="Do"><task id="in"/></transaction>');
  res = readBpmn(doc(inner, '<collaboration id="c"><participant id="a" processRef="p"/><participant id="b"/>'
    + '<messageFlow id="m" sourceRef="b" targetRef="in"/></collaboration>')).data;
  check('transaction expanded and message into inner content goes to subprocess',
    res.nodes.find((n) => n.id === 't')?.type === 'transaction' && res.nodes.find((n) => n.id === 't')?.expanded === true && res.messages[0].to === 't',
    res);

  const nested = readBpmn(doc('<laneSet><lane id="a" name="Ops"><childLaneSet><lane id="a1" name="Night">'
    + '<flowNodeRef>s</flowNodeRef></lane></childLaneSet></lane></laneSet>' + OK));
  check('nested lanes', eq(nested.data.lanes, [{ id: 'a1', name: 'Night' }])
    && eq(nested.data.laneGroups, [{ id: 'a', name: 'Ops', depth: 0, laneIds: ['a1'] }])
    && nested.infos.length === 0, nested);

  const cg = readBpmn(doc(OK + '<complexGateway id="g"/><callActivity id="k"/><task id="u"/>'));
  check('complex gateway and call activity', eq(cg.data.nodes.slice(-3).map((n) => n.type), ['complex', 'callActivity', 'task'])
    && cg.warnings.length === 0 && eq(cg.data.unsupported, []), cg);

  const phase2 = readBpmn(doc(
    '<startEvent id="s"/>'
    + '<sendTask id="t1" name="Send"/><receiveTask id="t2" name="Receive"/>'
    + '<scriptTask id="t3" name="Script"/><businessRuleTask id="t4" name="Rule"/>'
    + '<callActivity id="t5" name="Call"/>'
    + '<boundaryEvent id="b1" attachedToRef="t5"><timerEventDefinition id="td1"/></boundaryEvent>'
    + '<endEvent id="e"/><endEvent id="e2"/>'
    + flow('f1', 's', 't1') + flow('f2', 't1', 't2') + flow('f3', 't2', 't3')
    + flow('f4', 't3', 't4') + flow('f5', 't4', 't5') + flow('f6', 't5', 'e')
    + flow('f7', 'b1', 'e2'),
  ));
  check('phase 2 task types & callActivity', eq(phase2.data.nodes.slice(1, 6).map((n) => n.type),
    ['sendTask', 'receiveTask', 'scriptTask', 'businessRuleTask', 'callActivity'])
    && eq(phase2.data.unsupported, []) && phase2.warnings.length === 0 && phase2.data.events.length === 1, phase2);

  const phase3Xml = `<definitions xmlns="${BPMN_MODEL_NS}">`
    + '<signalEventDefinition id="ref_sig"/><timerEventDefinition id="ref_tim"/>'
    + '<process id="p">'
    + '<startEvent id="s_cond"><conditionalEventDefinition id="d1"/></startEvent>'
    + '<startEvent id="s_sig"><signalEventDefinition id="d2"/></startEvent>'
    + '<startEvent id="s_esc"><escalationEventDefinition id="d3"/></startEvent>'
    + '<startEvent id="s_mult"><messageEventDefinition id="d4"/><timerEventDefinition id="d5"/></startEvent>'
    + '<startEvent id="s_pmult" parallelMultiple="true"><eventDefinitionRef>ref_sig</eventDefinitionRef><eventDefinitionRef>ref_tim</eventDefinitionRef></startEvent>'
    + '<intermediateCatchEvent id="c_link"><linkEventDefinition id="d6"/></intermediateCatchEvent>'
    + '<intermediateCatchEvent id="c_pmult" parallelMultiple="true"><signalEventDefinition id="d7"/><conditionalEventDefinition id="d8"/></intermediateCatchEvent>'
    + '<intermediateThrowEvent id="t_link"><linkEventDefinition id="d9"/></intermediateThrowEvent>'
    + '<intermediateThrowEvent id="t_comp"><compensateEventDefinition id="d10"/></intermediateThrowEvent>'
    + '<intermediateThrowEvent id="t_mult"><signalEventDefinition id="d11"/><escalationEventDefinition id="d12"/></intermediateThrowEvent>'
    + '<task id="tk" name="Work"/>'
    + '<boundaryEvent id="b_cancel" attachedToRef="tk"><cancelEventDefinition id="d13"/></boundaryEvent>'
    + '<boundaryEvent id="b_comp" attachedToRef="tk"><compensateEventDefinition id="d14"/></boundaryEvent>'
    + '<boundaryEvent id="b_pmult" attachedToRef="tk" cancelActivity="false" parallelMultiple="true"><messageEventDefinition id="d15"/><signalEventDefinition id="d16"/></boundaryEvent>'
    + '<endEvent id="e_term"><terminateEventDefinition id="d17"/></endEvent>'
    + '<endEvent id="e_cancel"><cancelEventDefinition id="d18"/></endEvent>'
    + '<endEvent id="e_esc"><escalationEventDefinition id="d19"/></endEvent>'
    + '<endEvent id="e_comp"><compensateEventDefinition id="d20"/></endEvent>'
    + '<endEvent id="e_mult"><errorEventDefinition id="d21"/><signalEventDefinition id="d22"/></endEvent>'
    + '</process></definitions>';
  const phase3 = readBpmn(phase3Xml);
  const p3Nodes = Object.fromEntries(phase3.data.nodes.map((n) => [n.id, n]));
  const p3Events = Object.fromEntries(phase3.data.events.map((e) => [e.id, e]));
  check('phase 3 single triggers', p3Nodes.s_cond.event === 'conditional'
    && p3Nodes.s_sig.event === 'signal' && p3Nodes.s_esc.event === 'escalation'
    && p3Nodes.c_link.event === 'link' && p3Nodes.t_link.event === 'link'
    && p3Nodes.t_comp.event === 'compensation' && p3Events.b_cancel.event === 'cancel'
    && p3Events.b_comp.event === 'compensation' && p3Nodes.e_term.event === 'terminate'
    && p3Nodes.e_cancel.event === 'cancel' && p3Nodes.e_esc.event === 'escalation'
    && p3Nodes.e_comp.event === 'compensation', { p3Nodes, p3Events });
  check('phase 3 multiple & parallelMultiple', p3Nodes.s_mult.event === 'multiple'
    && eq(p3Nodes.s_mult.triggers, ['message', 'timer'])
    && p3Nodes.s_pmult.event === 'parallelMultiple' && eq(p3Nodes.s_pmult.triggers, ['signal', 'timer'])
    && p3Nodes.c_pmult.event === 'parallelMultiple' && eq(p3Nodes.c_pmult.triggers, ['signal', 'conditional'])
    && p3Nodes.t_mult.event === 'multiple' && eq(p3Nodes.t_mult.triggers, ['signal', 'escalation'])
    && p3Events.b_pmult.event === 'parallelMultiple' && p3Events.b_pmult.interrupting === false
    && eq(p3Events.b_pmult.triggers, ['message', 'signal'])
    && p3Nodes.e_mult.event === 'multiple' && eq(p3Nodes.e_mult.triggers, ['error', 'signal']), { p3Nodes, p3Events });
  check('phase 3 zero unsupported warnings', eq(phase3.data.unsupported, []) && phase3.warnings.length === 0, phase3);

  const phase4Xml = `<definitions xmlns="${BPMN_MODEL_NS}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><process id="p">`
    + '<startEvent id="s"/>'
    + '<task id="t_loop" name="Loop Work" default="f_def"><standardLoopCharacteristics/></task>'
    + '<userTask id="t_par" name="Parallel Review"><multiInstanceLoopCharacteristics/></userTask>'
    + '<serviceTask id="t_seq" name="Seq Batch"><multiInstanceLoopCharacteristics isSequential="true"/></serviceTask>'
    + '<task id="t_comp" name="Undo Charge" isForCompensation="true"/>'
    + '<subProcess id="sub_mi" name="Sub Batch" isForCompensation="true"><multiInstanceLoopCharacteristics isSequential="false"/></subProcess>'
    + '<callActivity id="call_loop" name="Call Loop"><standardLoopCharacteristics/></callActivity>'
    + '<complexGateway id="gw_cx" name="Complex" default="f_cx_def"/>'
    + '<eventBasedGateway id="gw_peb" name="Wait Both" eventGatewayType="parallel" instantiate="true"/>'
    + '<eventBasedGateway id="gw_eb" name="Wait One" eventGatewayType="Exclusive"/>'
    + '<intermediateCatchEvent id="c1"><messageEventDefinition id="d1"/></intermediateCatchEvent>'
    + '<intermediateCatchEvent id="c2"><timerEventDefinition id="d2"/></intermediateCatchEvent>'
    + '<endEvent id="e"/>'
    + '<sequenceFlow id="f1" sourceRef="s" targetRef="t_loop"/>'
    + '<sequenceFlow id="f_cond" name="Retry" sourceRef="t_loop" targetRef="t_par"><conditionExpression xsi:type="tFormalExpression">retry</conditionExpression></sequenceFlow>'
    + '<sequenceFlow id="f_def" sourceRef="t_loop" targetRef="t_seq"/>'
    + '<sequenceFlow id="f2" sourceRef="t_par" targetRef="gw_cx"/>'
    + '<sequenceFlow id="f3" sourceRef="t_seq" targetRef="gw_cx"/>'
    + '<sequenceFlow id="f_cx_cond" name="Special" sourceRef="gw_cx" targetRef="sub_mi"><conditionExpression>ok</conditionExpression></sequenceFlow>'
    + '<sequenceFlow id="f_cx_def" sourceRef="gw_cx" targetRef="call_loop"/>'
    + '<sequenceFlow id="f4" sourceRef="sub_mi" targetRef="gw_peb"/>'
    + '<sequenceFlow id="f5" sourceRef="call_loop" targetRef="gw_eb"/>'
    + '<sequenceFlow id="f6" sourceRef="gw_peb" targetRef="c1"/>'
    + '<sequenceFlow id="f7" sourceRef="gw_peb" targetRef="c2"/>'
    + '<sequenceFlow id="f8" sourceRef="gw_eb" targetRef="c1"/>'
    + '<sequenceFlow id="f9" sourceRef="c1" targetRef="t_comp"/>'
    + '<sequenceFlow id="f10" sourceRef="c2" targetRef="e"/>'
    + '<sequenceFlow id="f11" sourceRef="t_comp" targetRef="e"/>'
    + '</process></definitions>';
  const phase4 = readBpmn(phase4Xml);
  const p4Nodes = Object.fromEntries(phase4.data.nodes.map((n) => [n.id, n]));
  const p4Edges = Object.fromEntries(phase4.data.edges.map((e) => [e.id, e]));
  check('phase 4 gateways', p4Nodes.gw_cx.type === 'complex' && p4Nodes.gw_peb.type === 'parallelEventBased' && p4Nodes.gw_eb.type === 'eventBased', p4Nodes);
  check('phase 4 conditional & default edges', p4Edges.f_cond.conditional === true && !p4Edges.f_cond.default
    && p4Edges.f_def.default === true && !p4Edges.f_def.conditional
    && p4Edges.f_cx_cond.conditional === true && p4Edges.f_cx_def.default === true, p4Edges);
  check('phase 4 activity markers', p4Nodes.t_loop.loop === 'standard' && !p4Nodes.t_loop.compensation
    && p4Nodes.t_par.loop === 'parallel'
    && p4Nodes.t_seq.loop === 'sequential'
    && p4Nodes.t_comp.compensation === true && !p4Nodes.t_comp.loop
    && p4Nodes.sub_mi.type === 'subprocess' && p4Nodes.sub_mi.loop === 'parallel' && p4Nodes.sub_mi.compensation === true
    && p4Nodes.call_loop.type === 'callActivity' && p4Nodes.call_loop.loop === 'standard', p4Nodes);
  check('phase 4 zero unsupported warnings', eq(phase4.data.unsupported, []) && phase4.warnings.length === 0, phase4);
  const p4Audit = auditBatch([phase4.data])[0];
  check('phase 4 audit clean', p4Audit.issues.length === 0 && p4Audit.budget_warnings.length === 0, p4Audit);

  const phase5Xml = `<definitions xmlns="${BPMN_MODEL_NS}">`
    + '<dataStore id="ds_sharepoint" name="SharePoint"/>'
    + '<dataStore id="ds_erp" name="ERP Raw"/>'
    + '<category id="cat_1"><categoryValue id="cv_approval" value="Approval Phase"/></category>'
    + '<process id="p">'
    + '<ioSpecification id="io_1">'
    + '<dataInput id="din_order" name="Order Request" isCollection="true"/>'
    + '<dataOutput id="dout_inv" name="Invoice PDF"/>'
    + '<inputSet id="is_1"><dataInputRefs>din_order</dataInputRefs></inputSet>'
    + '<outputSet id="os_1"><dataOutputRefs>dout_inv</dataOutputRefs></outputSet>'
    + '</ioSpecification>'
    + '<startEvent id="s" name="Start"/>'
    + '<userTask id="t_rev" name="Review Contract">'
    + '<dataInputAssociation id="da_in_1"><sourceRef>din_order</sourceRef></dataInputAssociation>'
    + '<dataInputAssociation><sourceRef>do_standalone</sourceRef></dataInputAssociation>'
    + '<dataOutputAssociation id="da_out_1"><targetRef>dor_contract</targetRef></dataOutputAssociation>'
    + '</userTask>'
    + '<serviceTask id="t_post" name="Post Invoice" categoryValueRef="cv_inline">'
    + '<dataInputAssociation id="da_in_2"><sourceRef>dsr_sp</sourceRef></dataInputAssociation>'
    + '<dataOutputAssociation id="da_out_2"><targetRef>dsr_erp</targetRef></dataOutputAssociation>'
    + '<dataOutputAssociation id="da_out_3"><targetRef>dout_inv</targetRef></dataOutputAssociation>'
    + '<dataOutputAssociation id="da_out_4"><targetRef>dor_items</targetRef></dataOutputAssociation>'
    + '</serviceTask>'
    + '<endEvent id="e" name="Done"/>'
    + '<dataStoreReference id="dsr_sp" dataStoreRef="ds_sharepoint"/>'
    + '<dataStoreReference id="dsr_erp" name="ERP Database" dataStoreRef="ds_erp"/>'
    + '<dataObject id="do_contract" isCollection="false"/>'
    + '<dataObjectReference id="dor_contract" name="Contract" dataObjectRef="do_contract"><dataState id="st_1" name="Signed"/></dataObjectReference>'
    + '<dataObject id="do_items" isCollection="true"/>'
    + '<dataObjectReference id="dor_items" name="Line Items" dataObjectRef="do_items"/>'
    + '<dataObject id="do_standalone" name="Raw Input"/>'
    + '<dataObject id="do_unused" name="Unused"/>'
    + '<group id="grp_approval" categoryValueRef="cv_approval"/>'
    + '<group id="grp_inline" name="Inline Group" categoryValueRef="cv_inline"/>'
    + '<association id="ga_1" sourceRef="grp_approval" targetRef="t_rev"/>'
    + '<association id="ga_2" sourceRef="grp_approval" targetRef="t_post"/>'
    + '<sequenceFlow id="f1" sourceRef="s" targetRef="t_rev"/>'
    + '<sequenceFlow id="f2" sourceRef="t_rev" targetRef="t_post"/>'
    + '<sequenceFlow id="f3" sourceRef="t_post" targetRef="e"/>'
    + '</process></definitions>';
  const phase5 = readBpmn(phase5Xml);
  const p5Items = Object.fromEntries(phase5.data.dataItems.map((d) => [d.id, d]));
  const p5Groups = Object.fromEntries(phase5.data.groups.map((g) => [g.id, g]));
  check('phase 5 dataItems', eq(p5Items.dsr_sp, { id: 'dsr_sp', kind: 'dataStore', label: 'SharePoint' })
    && eq(p5Items.dsr_erp, { id: 'dsr_erp', kind: 'dataStore', label: 'ERP Database' })
    && eq(p5Items.dor_contract, { id: 'dor_contract', kind: 'dataObject', label: 'Contract', state: 'Signed' })
    && eq(p5Items.dor_items, { id: 'dor_items', kind: 'dataObject', label: 'Line Items', collection: true })
    && eq(p5Items.din_order, { id: 'din_order', kind: 'dataInput', label: 'Order Request', collection: true })
    && eq(p5Items.dout_inv, { id: 'dout_inv', kind: 'dataOutput', label: 'Invoice PDF' })
    && eq(p5Items.do_standalone, { id: 'do_standalone', kind: 'dataObject', label: 'Raw Input' })
    && !p5Items.do_unused, p5Items);
  check('phase 5 dataLinks', phase5.data.dataLinks.length === 7
    && eq(phase5.data.dataLinks[0], { id: 'da_in_1', from: 'din_order', to: 't_rev' })
    && phase5.data.dataLinks[1].from === 'do_standalone' && phase5.data.dataLinks[1].to === 't_rev'
    && eq(phase5.data.dataLinks[2], { id: 'da_out_1', from: 't_rev', to: 'dor_contract' }), phase5.data.dataLinks);
  check('phase 5 groups', eq(p5Groups.grp_approval, { id: 'grp_approval', label: 'Approval Phase', targets: ['t_rev', 't_post'] })
    && eq(p5Groups.grp_inline, { id: 'grp_inline', label: 'Inline Group', targets: ['t_post'] }), p5Groups);
  check('phase 5 zero unsupported warnings', eq(phase5.data.unsupported, []) && phase5.warnings.length === 0, phase5);
  const p5Audit = auditBatch([phase5.data])[0];
  check('phase 5 audit clean', p5Audit.issues.length === 0 && p5Audit.budget_warnings.length === 0, p5Audit);

  const phase6Xml = `<definitions xmlns="${BPMN_MODEL_NS}">`
    + '<collaboration id="c"><participant id="pool_1" name="Enterprise Ops" processRef="p"/></collaboration>'
    + '<process id="p">'
    + '<laneSet id="ls_1">'
    + '<lane id="lg_ops" name="Operations">'
    + '<childLaneSet id="cls_1">'
    + '<lane id="l_in" name="Intake"><flowNodeRef>s</flowNodeRef></lane>'
    + '<lane id="lg_ful" name="Fulfillment">'
    + '<childLaneSet id="cls_2">'
    + '<lane id="l_pick" name="Pick"><flowNodeRef>t1</flowNodeRef></lane>'
    + '<lane id="l_pack" name="Pack"><flowNodeRef>t2</flowNodeRef></lane>'
    + '</childLaneSet>'
    + '</lane>'
    + '</childLaneSet>'
    + '</lane>'
    + '<lane id="l_audit" name="Audit"><flowNodeRef>e</flowNodeRef></lane>'
    + '</laneSet>'
    + '<startEvent id="s"/><task id="t1" name="Pick"/><task id="t2" name="Pack"/><endEvent id="e"/>'
    + flow('f1', 's', 't1') + flow('f2', 't1', 't2') + flow('f3', 't2', 'e')
    + '</process></definitions>';
  const phase6 = readBpmn(phase6Xml);
  check('phase 6 2-level + mixed-depth lanes', eq(phase6.data.lanes, [
    { id: 'l_in', name: 'Intake' }, { id: 'l_pick', name: 'Pick' },
    { id: 'l_pack', name: 'Pack' }, { id: 'l_audit', name: 'Audit' },
  ]) && eq(phase6.data.laneGroups, [
    { id: 'lg_ops', name: 'Operations', depth: 0, laneIds: ['l_in', 'l_pick', 'l_pack'] },
    { id: 'lg_ful', name: 'Fulfillment', depth: 1, parentId: 'lg_ops', laneIds: ['l_pick', 'l_pack'] },
  ]) && phase6.infos.length === 0 && phase6.warnings.length === 0, phase6);

  const p6MixedDirect = readBpmn(doc('<laneSet id="ls">'
    + '<lane id="lg_p" name="Parent"><flowNodeRef>s</flowNodeRef>'
    + '<childLaneSet id="cls"><lane id="l_c" name="Child"><flowNodeRef>t</flowNodeRef><flowNodeRef>e</flowNodeRef></lane></childLaneSet>'
    + '</lane></laneSet>' + OK));
  const p6Nodes = Object.fromEntries(p6MixedDirect.data.nodes.map((n) => [n.id, n]));
  check('phase 6 direct flowNodeRef + childLaneSet synthetic leaf at top',
    p6MixedDirect.data.lanes.length === 2
    && p6MixedDirect.data.lanes[0].id === 'lg_p_direct'
    && p6MixedDirect.data.lanes[1].id === 'l_c'
    && p6Nodes.s.laneId === 'lg_p_direct' && p6Nodes.t.laneId === 'l_c'
    && eq(p6MixedDirect.data.laneGroups, [{ id: 'lg_p', name: 'Parent', depth: 0, laneIds: ['lg_p_direct', 'l_c'] }]),
    p6MixedDirect.data);

  const p6Audit = auditBatch([phase6.data, p6MixedDirect.data]);
  check('phase 6 audit clean', p6Audit.every((r) => r.issues.length === 0 && r.budget_warnings.length === 0), p6Audit);
}

// Phase 7: expanded subprocesses, event subprocesses, transactions, ad-hoc subprocesses, non-interrupting start
{
  const phase7Xml = doc(`
    <startEvent id="s0" name="Start"/>
    <subProcess id="sub_exp" name="Fulfill Order">
      <startEvent id="ss1" name="Begin"/>
      <userTask id="st1" name="Pick Items"/>
      <endEvent id="se1" name="Packed"/>
      <sequenceFlow id="sf1" sourceRef="ss1" targetRef="st1"/>
      <sequenceFlow id="sf2" sourceRef="st1" targetRef="se1"/>
    </subProcess>
    <subProcess id="sub_col" name="Collapsed Sub"/>
    <transaction id="tx_1" name="Process Payment">
      <startEvent id="ts1" name="Pay"/>
      <serviceTask id="tt1" name="Charge Card"/>
      <endEvent id="te1" name="Charged"/>
      <sequenceFlow id="tf1" sourceRef="ts1" targetRef="tt1"/>
      <sequenceFlow id="tf2" sourceRef="tt1" targetRef="te1"/>
    </transaction>
    <boundaryEvent id="bc_1" name="Payment Cancelled" attachedToRef="tx_1">
      <cancelEventDefinition/>
    </boundaryEvent>
    <adHocSubProcess id="ah_1" name="Handle Exceptions">
      <userTask id="at1" name="Call Customer"/>
      <serviceTask id="at2" name="Retry API"/>
    </adHocSubProcess>
    <subProcess id="ev_1" name="Urgent Escalation" triggeredByEvent="true">
      <startEvent id="es1" name="Alert" isInterrupting="false"><messageEventDefinition/></startEvent>
      <userTask id="et1" name="Notify Lead"/>
      <endEvent id="ee1" name="Notified"/>
      <sequenceFlow id="ef1" sourceRef="es1" targetRef="et1"/>
      <sequenceFlow id="ef2" sourceRef="et1" targetRef="ee1"/>
    </subProcess>
    <endEvent id="e0" name="Done"/>
    <endEvent id="e_cancel" name="Aborted"/>
    <sequenceFlow id="f1" sourceRef="s0" targetRef="sub_exp"/>
    <sequenceFlow id="f2" sourceRef="sub_exp" targetRef="sub_col"/>
    <sequenceFlow id="f3" sourceRef="sub_col" targetRef="tx_1"/>
    <sequenceFlow id="f4" sourceRef="tx_1" targetRef="ah_1"/>
    <sequenceFlow id="f5" sourceRef="ah_1" targetRef="e0"/>
    <sequenceFlow id="fc" sourceRef="bc_1" targetRef="e_cancel"/>
  `);
  const phase7 = readBpmn(phase7Xml);
  check('phase 7 reads with zero warnings and zero unsupported',
    phase7.warnings.length === 0 && phase7.data.unsupported.length === 0, phase7);
  const byId = Object.fromEntries(phase7.data.nodes.map((n) => [n.id, n]));
  check('phase 7 collapsed vs expanded subprocess',
    !byId.sub_col.expanded && !byId.sub_col.inner && byId.sub_exp.expanded === true && byId.sub_exp.inner.nodes.length === 3, byId);
  check('phase 7 event subprocess and non-interrupting start',
    byId.ev_1.eventSubprocess === true && byId.ev_1.expanded === true
    && byId.ev_1.inner.nodes.find((n) => n.id === 'es1')?.interrupting === false, byId.ev_1);
  check('phase 7 transaction + Cancel boundary event + adHocSubProcess',
    byId.tx_1.type === 'transaction' && byId.tx_1.expanded === true
    && phase7.data.events.find((e) => e.id === 'bc_1')?.event === 'cancel'
    && byId.ah_1.type === 'adHocSubprocess' && byId.ah_1.expanded === true && byId.ah_1.inner.edges.length === 0,
    { tx: byId.tx_1, ah: byId.ah_1, events: phase7.data.events });
  const p7Audit = auditBatch([phase7.data]);
  check('phase 7 audit clean (eventSubprocess and adHocSubProcess exempt from flow warnings)',
    p7Audit[0].issues.length === 0 && p7Audit[0].budget_warnings.length === 0, p7Audit);
}

// Phase 8: multiple open pools, independent lanes, closed pool, cross-pool messageFlows
{
  const phase8Xml = `<definitions xmlns="${BPMN_MODEL_NS}">
    <collaboration id="c" name="Multi-Pool Supply Chain">
      <participant id="pool_buyer" name="Buyer Organization" processRef="proc_buyer"/>
      <participant id="pool_sup" name="Supplier Organization" processRef="proc_sup"/>
      <participant id="part_carrier" name="Carrier"/>
      <messageFlow id="m_po" name="Send PO" sourceRef="b_send" targetRef="s_start"/>
      <messageFlow id="m_ack" name="Order Ack" sourceRef="s_ack" targetRef="b_wait"/>
      <messageFlow id="m_ship" name="Ship Order" sourceRef="s_ship" targetRef="part_carrier"/>
      <messageFlow id="m_track" name="Tracking" sourceRef="part_carrier" targetRef="b_recv"/>
    </collaboration>
    <process id="proc_buyer" isExecutable="false">
      <laneSet id="ls_b">
        <lane id="lb_proc" name="Procurement"><flowNodeRef>b_start</flowNodeRef><flowNodeRef>b_send</flowNodeRef><flowNodeRef>b_wait</flowNodeRef><flowNodeRef>b_recv</flowNodeRef></lane>
        <lane id="lb_ap" name="Accounts Payable"><flowNodeRef>b_pay</flowNodeRef><flowNodeRef>b_end</flowNodeRef></lane>
      </laneSet>
      <startEvent id="b_start" name="Need"/>
      <sendTask id="b_send" name="Send PO"/>
      <intermediateCatchEvent id="b_wait" name="Ack"><messageEventDefinition/></intermediateCatchEvent>
      <receiveTask id="b_recv" name="Receive Goods"/>
      <userTask id="b_pay" name="Pay Invoice"/>
      <endEvent id="b_end" name="Closed"/>
      <sequenceFlow id="bf1" sourceRef="b_start" targetRef="b_send"/>
      <sequenceFlow id="bf2" sourceRef="b_send" targetRef="b_wait"/>
      <sequenceFlow id="bf3" sourceRef="b_wait" targetRef="b_recv"/>
      <sequenceFlow id="bf4" sourceRef="b_recv" targetRef="b_pay"/>
      <sequenceFlow id="bf5" sourceRef="b_pay" targetRef="b_end"/>
    </process>
    <process id="proc_sup" isExecutable="false">
      <laneSet id="ls_s">
        <lane id="ls_desk" name="Order Desk"><flowNodeRef>s_start</flowNodeRef><flowNodeRef>s_ack</flowNodeRef></lane>
        <lane id="ls_wh" name="Warehouse"><flowNodeRef>s_ship</flowNodeRef><flowNodeRef>s_end</flowNodeRef></lane>
      </laneSet>
      <startEvent id="s_start" name="Order In"><messageEventDefinition/></startEvent>
      <sendTask id="s_ack" name="Confirm Order"/>
      <manualTask id="s_ship" name="Dispatch Goods"/>
      <endEvent id="s_end" name="Shipped"/>
      <sequenceFlow id="sf1" sourceRef="s_start" targetRef="s_ack"/>
      <sequenceFlow id="sf2" sourceRef="s_ack" targetRef="s_ship"/>
      <sequenceFlow id="sf3" sourceRef="s_ship" targetRef="s_end"/>
    </process>
  </definitions>`;
  const phase8 = readBpmn(phase8Xml);
  check('phase 8 reads 2 open pools + 1 closed pool with zero warnings/unsupported',
    phase8.warnings.length === 0 && phase8.data.unsupported.length === 0
    && phase8.data.pool?.id === 'pool_buyer'
    && phase8.data.extraPools?.length === 1
    && eq(phase8.data.extraPools[0].pool, { id: 'pool_sup', name: 'Supplier Organization', processId: 'proc_sup' })
    && eq(phase8.data.participants, [{ id: 'part_carrier', name: 'Carrier' }])
    && phase8.data.lanes.length === 2
    && phase8.data.extraPools[0].lanes.length === 2
    && phase8.data.messages.length === 4, phase8);
  const badSameExtra = readBpmn(phase8Xml.replace('targetRef="b_wait"', 'targetRef="s_ship"'));
  const p8Audits = auditBatch([phase8.data, badSameExtra.data]);
  check('phase 8 audit clean on valid multi-pool and catches same-pool message in extraPool',
    p8Audits[0].issues.length === 0 && p8Audits[0].budget_warnings.length === 0
    && p8Audits[1].issues.some((e) => e.includes('inside one pool')), p8Audits);
}

// Unsafe XML & parser edge checks
{
  const unsafe = [
    ['entity decl rejected', '<!ENTITY x "1">' + doc(), 'DOCTYPE'],
    ['unknown entity rejected', doc(OK.replace('Do', '&nope;')), 'Bad XML'],
    ['duplicate attr rejected', doc(OK.replace('name="Do"', 'name="Do" name="Again"')), 'duplicate attribute'],
    ['duplicate ns attr rejected', `<definitions xmlns="${BPMN_MODEL_NS}" xmlns:a="urn:1" xmlns:b="urn:1" a:x="1" b:x="2"><process id="p">${OK}</process></definitions>`, 'duplicate attribute'],
    ['unclosed tag rejected', '<definitions xmlns="' + BPMN_MODEL_NS + '"><process id="p">', 'unclosed tag'],
    ['junk after root rejected', doc() + '<extra/>', 'junk after document element'],
  ];
  for (const [name, xml, expect] of unsafe) {
    const r = readSafe(xml);
    check(`xml safety: ${name}`, !r.ok && r.errors.some((e) => e.includes(expect)), r.errors);
  }
  const cdata = readBpmn(doc(OK.replace('Do', '&amp; &#65; &#x42;') + '<textAnnotation id="n"><text><![CDATA[A < B & C]]></text></textAnnotation>')).data;
  check('xml entities and CDATA', cdata.nodes[1].label === '& A B' && cdata.notes[0].text === 'A < B & C', { label: cdata.nodes[1].label, note: cdata.notes[0].text });
  const protoXml = doc('<startEvent id="__proto__"/><task id="constructor" name="Do"/><endEvent id="toString"/><sequenceFlow id="hasOwnProperty" sourceRef="__proto__" targetRef="constructor"/><sequenceFlow id="valueOf" sourceRef="constructor" targetRef="toString"/>');
  const protoData = readBpmn(protoXml).data;
  check('prototype-key ids safe', protoData.nodes.length === 3 && protoData.edges.length === 2, protoData.nodes);
}

// CLI
{
  const script = join(ROOT, 'scripts', 'bpmn_io.mjs');
  let run = spawnSync(process.execPath, [script, join(FIXTURES, 'claim.bpmn')], { encoding: 'utf8' });
  check('cli: prints model from file', run.status === 0 && JSON.parse(run.stdout).data.diagramType === 'bpmn', run.stderr);
  run = spawnSync(process.execPath, [script], { input: claimRaw, encoding: 'utf8' });
  check('cli: prints model from stdin', run.status === 0 && JSON.parse(run.stdout).data.diagramType === 'bpmn', run.stderr);
  run = spawnSync(process.execPath, [script, join(FIXTURES, 'missing.bpmn')], { encoding: 'utf8' });
  check('cli: error exits 1', run.status === 1 && run.stderr.startsWith('[ERROR]') && !run.stdout, run.stderr);
}

console.log(`${total - failed}/${total} cases passed`);
process.exit(failed ? 2 : 0);
