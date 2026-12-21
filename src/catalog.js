// Each category owns one skill. Buttons only create drafts, never run these workflows.
export const categories = [
  {
    id: 'finance', name: '财务报销', skill: 'cloudhouse-reimbursement-submit',
    primary: {
      id: 'reimburse', title: '报销', description: '提取发票信息，查重后提交报销。',
      keywords: '申请 录入 单据 PDF ZIP baoxiao',
      template: '发票文件位置（路径）：\n所属项目：',
    },
    secondary: {
      id: 'deduplicate', title: '发票查重', description: '核对报销记录，列出重复发票',
      keywords: '查验 重复 检查 去重',
      template: '只查重，列出重复、未提交和待核实的发票。不要写入或上传。\n发票文件位置（路径）：\n所属项目（选填）：',
    },
  },
  {
    id: 'attendance', name: '团队考勤', skill: 'cloudhouse-attendance-push',
    primary: {
      id: 'push', title: '考勤推送', description: '汇总上周工时，一次确认后统一推送。',
      keywords: '上周 消息 卡片 通知 打卡 kaoqin',
      template: '准备上周考勤推送。先核对规则、名单和工时，四类样板一次性确认后统一推送。\n考勤规则链接（选填）：\n名册链接或人员范围（选填）：',
    },
    secondary: {
      id: 'summary', title: '考勤汇总', description: '导出每周工时表',
      keywords: '工时 汇总表 统计 导出 Excel xlsx',
      template: '只汇总上周考勤，导出姓名、组别和时长三列的 Excel。不发样板、消息或公告。\n名册链接或人员范围（选填）：\n导出目录（选填）：',
    },
  },
  {
    id: 'wiki', name: '知识库', skill: 'cloudhouse-wiki-standards',
    primary: {
      id: 'organize', title: '知识库整理', description: '盘点页面，修订目录与索引。',
      keywords: '规范 文档 首页 导航 Wiki 整理 zhishiku',
      template: '先盘点知识库，列出拟修改的页面和方式，确认范围后再写入。\n知识空间或页面链接：\n整理要求（选填）：',
    },
    secondary: {
      id: 'audit', title: '知识库巡检', description: '列出空白页和过时索引',
      keywords: 'Wiki 审计 盘点 薄页 失效链接 检查 只读',
      template: '只读巡检，列出空白页、薄页、过时索引和不可访问的节点，不修改任何页面。\n知识空间或页面链接：',
    },
  },
  {
    id: 'development', name: '开发文档', skill: 'cloudhouse-dev-readme',
    primary: {
      id: 'write', title: '编写 README', description: '按团队规范创建或完善项目文档。',
      keywords: '代码仓库 项目说明 生成 修订 Github',
      template: '按大云屋规范创建或修订 README，保留已核实的内容，完成后运行离线校验。\n仓库路径（默认当前工作区）：\n补充要求（选填）：',
    },
    secondary: {
      id: 'review', title: '检查 README', description: '检查章节、链接和图片',
      keywords: '审查 校验 审核 只读 合规',
      template: '只检查 README 的结构、链接和图片，列出问题与修复建议，不修改文件。\n仓库路径（默认当前工作区）：',
    },
  },
]

export const tasks = ['primary', 'secondary'].flatMap(kind => categories.map(category => {
  const task = category[kind]
  return {
    ...task, kind, category: category.id, label: category.name, skill: category.skill,
    prompt: '/' + category.skill + '\n' + task.template,
  }
}))

const normalize = text => text.normalize('NFKC').toLowerCase().trim()

export function findTasks(category, query) {
  const words = normalize(query).split(/\s+/)
  return tasks.filter(task => {
    if (category && category !== task.category) return false
    const haystack = normalize([task.label, task.title, task.description, task.keywords, '/' + task.skill].join(' '))
    return words.every(word => haystack.includes(word))
  })
}
