// BPMN XML fixtures built into temporary files for dev/tests/e2e/e2e_bpmn.mjs.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function buildBpmnE2eFixtures(work) {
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

  const phase7Src = join(work, 'phase7-subprocesses.bpmn');
  writeFileSync(phase7Src, `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs">
  <process id="p7" name="Phase 7 Subprocesses" isExecutable="false">
    <startEvent id="s0" name="Start"/>
    <subProcess id="sub_exp" name="Fulfill Order">
      <startEvent id="ss1" name="Begin"/>
      <userTask id="st1" name="Pick Items"/>
      <exclusiveGateway id="sg1" name="In Stock?"/>
      <serviceTask id="st2" name="Ship Box"/>
      <endEvent id="se1" name="Shipped"/>
      <sequenceFlow id="sf1" sourceRef="ss1" targetRef="st1"/>
      <sequenceFlow id="sf2" sourceRef="st1" targetRef="sg1"/>
      <sequenceFlow id="sf3" name="Yes" sourceRef="sg1" targetRef="st2"/>
      <sequenceFlow id="sf4" sourceRef="st2" targetRef="se1"/>
    </subProcess>
    <transaction id="tx_1" name="Process Payment">
      <startEvent id="ts1" name="Pay"/>
      <serviceTask id="tt1" name="Charge Card"/>
      <endEvent id="te1" name="Paid"/>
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
      <endEvent id="ee1" name="Done"/>
      <sequenceFlow id="ef1" sourceRef="es1" targetRef="et1"/>
      <sequenceFlow id="ef2" sourceRef="et1" targetRef="ee1"/>
    </subProcess>
    <endEvent id="e0" name="Done"/>
    <endEvent id="e_cancel" name="Aborted"/>
    <sequenceFlow id="f1" sourceRef="s0" targetRef="sub_exp"/>
    <sequenceFlow id="f2" sourceRef="sub_exp" targetRef="tx_1"/>
    <sequenceFlow id="f3" sourceRef="tx_1" targetRef="ah_1"/>
    <sequenceFlow id="f4" sourceRef="ah_1" targetRef="e0"/>
    <sequenceFlow id="fc" sourceRef="bc_1" targetRef="e_cancel"/>
  </process>
</definitions>`);

  const phase8Src = join(work, 'phase8-multipool.bpmn');
  writeFileSync(phase8Src, `<?xml version="1.0" encoding="UTF-8"?>
<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d_p8" targetNamespace="http://example.com/bpmn">
  <collaboration id="c_p8">
    <participant id="pool_buyer" name="Buyer Organization" processRef="proc_buyer"/>
    <participant id="pool_supplier" name="Supplier Organization" processRef="proc_supplier"/>
    <participant id="pool_carrier" name="Carrier"/>
    <messageFlow id="mf_1" name="Purchase Order" sourceRef="b_send_po" targetRef="s_recv_po"/>
    <messageFlow id="mf_2" name="Order Confirmation" sourceRef="s_confirm" targetRef="b_recv_conf"/>
    <messageFlow id="mf_3" name="Dispatch Request" sourceRef="s_ship" targetRef="pool_carrier"/>
    <messageFlow id="mf_4" name="Invoice" sourceRef="s_invoice" targetRef="b_pay"/>
  </collaboration>
  <process id="proc_buyer" isExecutable="false">
    <laneSet id="ls_buyer">
      <lane id="ln_proc" name="Procurement">
        <flowNodeRef>b_start</flowNodeRef>
        <flowNodeRef>b_send_po</flowNodeRef>
        <flowNodeRef>b_recv_conf</flowNodeRef>
      </lane>
      <lane id="ln_ap" name="Accounts Payable">
        <flowNodeRef>b_pay</flowNodeRef>
        <flowNodeRef>b_end</flowNodeRef>
      </lane>
    </laneSet>
    <startEvent id="b_start" name="Need"/>
    <sendTask id="b_send_po" name="Send PO"/>
    <receiveTask id="b_recv_conf" name="Receive Conf"/>
    <userTask id="b_pay" name="Pay Invoice"/>
    <endEvent id="b_end" name="Settled"/>
    <sequenceFlow id="bf1" sourceRef="b_start" targetRef="b_send_po"/>
    <sequenceFlow id="bf2" sourceRef="b_send_po" targetRef="b_recv_conf"/>
    <sequenceFlow id="bf3" sourceRef="b_recv_conf" targetRef="b_pay"/>
    <sequenceFlow id="bf4" sourceRef="b_pay" targetRef="b_end"/>
  </process>
  <process id="proc_supplier" isExecutable="false">
    <laneSet id="ls_supplier">
      <lane id="ln_desk" name="Order Desk">
        <flowNodeRef>s_recv_po</flowNodeRef>
        <flowNodeRef>s_confirm</flowNodeRef>
        <flowNodeRef>s_invoice</flowNodeRef>
      </lane>
      <lane id="ln_wh" name="Warehouse">
        <flowNodeRef>s_pack</flowNodeRef>
        <flowNodeRef>s_ship</flowNodeRef>
        <flowNodeRef>s_end</flowNodeRef>
      </lane>
    </laneSet>
    <startEvent id="s_recv_po" name="PO Received"><messageEventDefinition/></startEvent>
    <sendTask id="s_confirm" name="Confirm Order"/>
    <userTask id="s_pack" name="Pack Goods"/>
    <sendTask id="s_ship" name="Hand Off Cargo"/>
    <sendTask id="s_invoice" name="Send Invoice"/>
    <endEvent id="s_end" name="Fulfilled"/>
    <sequenceFlow id="sf1" sourceRef="s_recv_po" targetRef="s_confirm"/>
    <sequenceFlow id="sf2" sourceRef="s_confirm" targetRef="s_pack"/>
    <sequenceFlow id="sf3" sourceRef="s_pack" targetRef="s_ship"/>
    <sequenceFlow id="sf4" sourceRef="s_ship" targetRef="s_invoice"/>
    <sequenceFlow id="sf5" sourceRef="s_invoice" targetRef="s_end"/>
  </process>
</definitions>`);

  return { allTasksSrc, allEventsSrc, phase4Src, phase5Src, phase6Src, phase7Src, phase8Src };
}
