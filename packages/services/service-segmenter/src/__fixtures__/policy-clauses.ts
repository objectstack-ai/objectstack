// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A small synthetic policy corpus and the colloquial questions asked of it:
 * twelve clauses, each question naming the one clause that answers it. Written
 * for this fixture (no customer text), in the shape of a company's rules:
 * leave, travel, procurement, confidentiality, contracts. The questions are
 * spoken the way employees ask, so most of their characters are noise for a
 * keyword search.
 */
export const CLAUSES: ReadonlyArray<{ id: string; text: string }> = [
  { id: 'annual_leave', text: '第十二条 员工累计工作已满1年不满10年的，年假5天；已满10年不满20年的，年假10天；已满20年的，年假15天。' },
  { id: 'sick_leave', text: '第十三条 员工因病需要停止工作治疗的，凭医院证明申请病假，病假期间按规定发放病假工资。' },
  { id: 'marriage_leave', text: '第十四条 员工本人结婚的，可享受婚假3天；符合晚婚条件的，婚假另行增加。' },
  { id: 'travel_lodging', text: '第二十条 出差人员住宿费按城市分级标准据实报销，一类城市每人每天不超过500元。' },
  { id: 'over_budget', text: '第二十一条 差旅费用超预算的，须事先提交超预算申请，经部门负责人和财务总监批准后方可列支。' },
  { id: 'entertainment', text: '第二十二条 业务招待费实行事前审批，招待标准不得超过公司规定的人均限额。' },
  { id: 'emergency_procurement', text: '第三十条 因突发事件需要应急采购的，由使用部门提出申请，经分管领导批准后先行采购，事后补办手续。' },
  { id: 'centralized_procurement', text: '第三十一条 单项金额在50万元以上的物资，实行集中采购，由采购中心统一组织招标。' },
  { id: 'declassification', text: '第四十条 涉密人员离岗离职的，实行脱密期管理，核心涉密人员脱密期为三年，重要涉密人员为二年。' },
  { id: 'tech_renovation', text: '第五十条 技改项目由生产技术部组织可行性论证，投资额超过1000万元的报集团董事会审议。' },
  { id: 'contract_review', text: '第六十条 合同签订前须经法务部门审核，重大合同须经总经理办公会审议通过。' },
  { id: 'overtime', text: '第七十条 员工加班须经部门负责人事先批准，加班时间可以安排调休，不能调休的支付加班工资。' },
];

export const QUESTIONS: ReadonlyArray<{ q: string; expect: string }> = [
  { q: '我在集团干了12年了，一年有几天年假？', expect: 'annual_leave' },
  { q: '刚来公司半年能休年假吗', expect: 'annual_leave' },
  { q: '生病了请假要什么材料，病假有没有工资', expect: 'sick_leave' },
  { q: '我下个月结婚，婚假能休几天？', expect: 'marriage_leave' },
  { q: '去上海出差住宿一晚最多能报多少钱', expect: 'travel_lodging' },
  { q: '这次出差的费用超预算了怎么办', expect: 'over_budget' },
  { q: '请客户吃饭的招待费要先审批吗', expect: 'entertainment' },
  { q: '设备突然坏了，能不能先买了再走流程，应急采购怎么弄', expect: 'emergency_procurement' },
  { q: '买一批60万的设备要不要招标', expect: 'centralized_procurement' },
  { q: '涉密岗位的同事辞职了，脱密期是多久', expect: 'declassification' },
  { q: '我们车间的技改项目投资1200万，需要谁来批', expect: 'tech_renovation' },
  { q: '跟供应商签合同之前要找法务看吗', expect: 'contract_review' },
  { q: '周末加班了可以换成调休吗', expect: 'overtime' },
  { q: '核心涉密人员离职后多长时间不能出国', expect: 'declassification' },
  { q: '差旅超预算需要谁批准', expect: 'over_budget' },
  { q: '工作满20年以后年假是多少天', expect: 'annual_leave' },
];
