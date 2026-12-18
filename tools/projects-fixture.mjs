import { normalizeProjectData } from '../lib/projects.js'

// Synthetic rows only. Never query the user's Feishu account during UI tests.
export function projectsFixture() {
  const people = ['林知夏', '陈远', '周雨桐', '许嘉宁', '沈安'].map((name, i) => ({ name, id: 'user' + i }))
  const projects = [
    ['大云屋官网改版', '软件组', '设计组'],
    ['智能工位预约系统', '硬件组', '软件组'],
    ['新成员培养计划', '运营组'],
    ['知识库内容迁移', '运营组'],
    ['年度成果展', '设计组'],
    ['校园开放日', '运营组'],
  ]
  const rows = [
    [0, '移动端首页适配', 0, '12-14', '等待设计组确认小屏导航方案', '首页与产品页已完成首轮适配，正在核对断点。'],
    [0, '项目案例内容校对', 1, '12-20', '', '已收集 8 份案例，待补充项目成果图。'],
    [0, '发布前回归测试', 2, '12-26', '', '', '未开始'],
    [0, '信息架构调整', 3], [0, '页面视觉设计', 4], [0, '路由配置', 2],
    [1, '门禁模块联调', 3, '12-22', '缺少新版控制板样机'], [1, '预约数据同步', 1, '12-24'],
    [1, '设备安装', 4], [1, '硬件选型', 3], [1, '原型验证', 2],
    [2, '课程安排', 2, '12-16'], [2, '导师分组', 4],
    [3, '文档分类', 3, '12-28'], [3, '清点历史资料', 2],
    [4, '场地申请', 4, '12-30', '', '', '未开始'], [5, '活动复盘', 1, '', '历史说明'],
  ]
  const starts = [9, 14, 21, 5, 6, 8, 11, null, 2, 1, 3, 9, 6, 18, 7, 23]
  const finished = { 3: 9, 4: 10, 5: 12, 8: 8, 9: 3, 10: 6, 12: 10, 14: 11 }
  const december = day => day && '2026-12-' + String(day).padStart(2, '0')
  return normalizeProjectData({
    now: new Date(2026, 11, 17, 14, 36), viewer: { openId: people[0].id, name: people[0].name, canCreate: true, canUpdate: true },
    meta: { nodesTableId: 'tblFixture', baseUrl: 'https://example.invalid/base' },
    projectRecords: projects.map(([name, ...groups], i) => ({
      record_id: 'p' + i, 项目名称: name, 参与组别: groups, 项目实际负责人: [people[i % people.length]],
      项目状态: i === 5 ? '已结束' : i === 4 ? '已立项（未开始）' : '进行中',
      优先级: 'P' + Math.floor(i / 2), 开始时间: '2026-11-03', 预计结束时间: '2026-12-' + (26 + i),
      项目文档: 'https://example.invalid/project', 项目群: [{ name: name + '协作群' }],
    })),
    nodeRecords: rows.map(([project, name, owner, due, blocker, progress, status], i) => ({
      record_id: 'n' + i, 所属项目: ['p' + project], 节点名称: name, 节点负责人: [people[owner]],
      优先级: 'P' + (i % 3), 节点状态: status || (due ? '进行中' : '已结束'),
      开始时间: december(starts[i]), 实际结束时间: december(finished[i]),
      节点当前卡点人工说明: blocker, 节点进度: progress, 预计结束时间: due && '2026-' + due,
      节点文档: 'https://example.invalid/node',
    })),
  })
}
