const code = String.fromCharCode(96)

// Earlier items stay visible first when the toolbar gets narrower.
export const formatTools = [
  { id: 'bold', name: '粗体', hint: 'Ctrl+B' },
  { id: 'italic', name: '斜体', hint: 'Ctrl+I' },
  { id: 'underline', name: '下划线', hint: 'Ctrl+U' },
  { id: 'headings', name: '标题与正文' },
  { id: 'bullet', name: '无序列表', hint: '- 项目' },
  { id: 'ordered', name: '有序列表', hint: '1. 项目' },
  { id: 'task', name: '任务清单', hint: '[ ] 事项' },
  { id: 'undo', name: '撤销', hint: 'Ctrl+Z' },
  { id: 'redo', name: '重做', hint: 'Ctrl+Y' },
  { id: 'color', name: '字体颜色' },
  { id: 'highlight', name: '背景颜色' },
  { id: 'strike', name: '删除线', hint: 'Ctrl+Shift+S' },
  { id: 'link', name: '链接' },
  { id: 'table', name: '表格' },
  { id: 'find', name: '查找替换', hint: 'Ctrl+F / Ctrl+H' },
  { id: 'image', name: '图片' },
  { id: 'align', name: '段落对齐' },
  { id: 'quote', name: '引用', hint: '> 引用' },
  { id: 'indent', name: '列表缩进', hint: 'Tab' },
  { id: 'outdent', name: '减少列表缩进', hint: 'Shift+Tab' },
  { id: 'code', name: '行内代码', hint: code + '代码' + code },
  { id: 'codeBlock', name: '代码块与语法高亮' },
  { id: 'rule', name: '分隔线', hint: '---' },
  { id: 'typography', name: '字体、字号与行高' },
  { id: 'emoji', name: '表情符号' },
  { id: 'math', name: '公式', hint: 'LaTeX' },
  { id: 'superscript', name: '上标' },
  { id: 'subscript', name: '下标' },
  { id: 'details', name: '折叠段落' },
  { id: 'outline', name: '标题目录' },
  { id: 'wordCount', name: '字数统计' },
  { id: 'drag', name: '显示段落拖动手柄' },
  { id: 'invisible', name: '显示不可见字符' },
] as const

export type FormatId = typeof formatTools[number]['id']
export type FormatTool = typeof formatTools[number]
export type InsertType = 'link' | 'image' | 'math'
export type TableSize = { rows: number; cols: number; withHeaderRow: boolean }
export type FormatValue = string | TableSize

export const optionGroups = {
  headings: [{ options: [
    { label: '正文', value: 'paragraph' },
    { label: '一级标题', value: 'h1' },
    { label: '二级标题', value: 'h2' },
    { label: '三级标题', value: 'h3' },
  ] }],
  align: [{ options: [
    { label: '左对齐', value: 'left' },
    { label: '居中', value: 'center' },
    { label: '右对齐', value: 'right' },
    { label: '两端对齐', value: 'justify' },
  ] }],
  typography: [
    { label: '字体', options: [
      { label: '默认字体', value: 'font:' },
      { label: '无衬线', value: 'font:sans-serif' },
      { label: '衬线', value: 'font:serif' },
      { label: '等宽', value: 'font:monospace' },
    ] },
    { label: '字号', options: [
      { label: '默认字号', value: 'size:' },
      ...[12, 14, 16, 18, 20, 24, 28, 32].map(size => ({ label: `${size} px`, value: `size:${size}px` })),
    ] },
    { label: '行高', options: [
      { label: '默认行高', value: 'line:' },
      ...['1.2', '1.5', '1.8', '2'].map(height => ({ label: `${height} 倍`, value: `line:${height}` })),
    ] },
  ],
  codeBlock: [{ options: [
    { label: '自动检测', value: 'auto' },
    { label: '纯文本', value: 'plaintext' },
    ...[
      ['JavaScript', 'javascript'], ['TypeScript', 'typescript'], ['Python', 'python'],
      ['HTML / XML', 'xml'], ['CSS', 'css'], ['JSON', 'json'],
      ['SQL', 'sql'], ['Shell', 'bash'], ['Java', 'java'],
    ].map(([label, value]) => ({ label, value })),
  ] }],
  image: [{ options: [
    { label: '从本机选择图片', value: 'file' },
    { label: '输入图片网址', value: 'url' },
  ] }],
} satisfies Partial<Record<FormatId, Array<{ label?: string; options: Array<{ label: string; value: string }> }>>>

export const tableActions = [
  ['上方插入行', 'addRowBefore'], ['下方插入行', 'addRowAfter'],
  ['左侧插入列', 'addColumnBefore'], ['右侧插入列', 'addColumnAfter'],
  ['删除当前行', 'deleteRow'], ['删除当前列', 'deleteColumn'],
  ['切换表头行', 'toggleHeaderRow'], ['合并所选单元格', 'mergeCells'],
  ['拆分当前单元格', 'splitCell'], ['删除表格', 'deleteTable'],
] as const
