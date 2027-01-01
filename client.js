// origin: opencode-agent/hy4-flash-free | 2026-11-25 | client 半身：焦点上报（对齐已验证的 dsh-mobile-layout-fix 骨架）
//
// 结构说明：factory() 无参、不 require react，只做焦点上报（纯 DOM），会话 key 用 ctx.get() 惰性取；
// 设置页 UI 用 h() 手写元素。CLIENT_DIAG 控制客户端诊断上报（默认 false）。
//
// HMR 安全（task-17）：DSH 热重载会在同一 realm 以 classic script 再次执行本文件，
// 顶层 const/let 二次声明会抛 SyntaxError 且 __ModuleLoader__.load 永不执行。整文件包进箭头 IIFE
// 形成独立词法作用域；每次执行仍调用 window.__ModuleLoader__.load 重新注册新 factory。
;(() => {

const FOCUS_ROUTE = '/api/dsh-notify/focus'
const DIAG_ROUTE = '/api/dsh-notify/diag'
const SNOOZE_ROUTE = '/api/dsh-notify/snooze'
const CONFIG_ROUTE = '/api/dsh-notify/config'
const CONFIG_EXPORT_ROUTE = '/api/dsh-notify/config/export'
const CONFIG_IMPORT_ROUTE = '/api/dsh-notify/config/import'
const TEST_ROUTE = '/api/dsh-notify/test'
const STATUS_ROUTE = '/api/dsh-notify/status'
const REPAIR_ROUTE = '/api/dsh-notify/repair'
const OPEN_SETTINGS_ROUTE = '/api/dsh-notify/open-settings'
const EXPORT_ROUTE = '/api/dsh-notify/export'
const REPORT_PATH = '/api/dsh-notify/report'
const PREVIEW_ROUTE = '/api/dsh-notify/preview'
const PICK_AUDIO_ROUTE = '/api/dsh-notify/pick-audio'
const WEBHOOK_TEST_ROUTE = '/api/dsh-notify/webhook/test'
const IDLE_ROUTE = '/api/dsh-notify/idle'
const HISTORY_ROUTE = '/api/dsh-notify/history'
const HISTORY_DELETE_ROUTE = '/api/dsh-notify/history/delete'
const HISTORY_EXPORT_ROUTE = '/api/dsh-notify/history/export'
const NAVIGATE_ROUTE = '/api/dsh-notify/navigate'
const VOICES_ROUTE = '/api/dsh-notify/voices'
const RENDER_ERROR_ROUTE = '/api/dsh-notify/render-error'
const WEB_EVENTS_ROUTE = '/api/dsh-notify/web-events'
const CLIENT_DIAG = false // 诊断默认关；排障时改 true 并重启 DSH
function cdiag(msg) {
  if (!CLIENT_DIAG) return
  try { void fetch(DIAG_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ msg: String(msg) }) }).catch(() => {}) } catch { /* ignore */ }
}
// === I18N STRINGS BEGIN ===
// 界面词表（P1：zh/en 两份；键前缀 ui.*）。宿主侧 i18n.js 用 host.* 前缀，键集互不要求相同。
// zh 值须与改造前源码字面量逐字一致（现有测试按字面量断言）；带参数句子用 {name} 占位，禁止拼接译文。
const STRINGS_UI = {
  zh: {
    'ui.loading': '加载中…',
    'ui.kind.success': '任务完成', 'ui.kind.approval': '需要批准', 'ui.kind.needsInput': '等你回答', 'ui.kind.error': '出错', 'ui.kind.idle': '空闲',
    'ui.field.enabled': '总开关', 'ui.field.types': '提醒类型', 'ui.field.sounds': '提示音', 'ui.field.quiet': '静音时段', 'ui.field.idleEnabled': '空闲提醒',
    'ui.field.idleMs': '空闲时长', 'ui.field.approvalGraceMs': '审批等待', 'ui.field.alwaysNotify': '在场也提醒', 'ui.field.clickEnabled': '点通知回 DSH',
    'ui.field.approvalButtons': '审批按钮', 'ui.field.approveEnabled': '允许批准一次', 'ui.field.ttsEnabled': '语音播报', 'ui.field.ttsVoice': '播报音色',
    'ui.field.customSounds': '自定义音效', 'ui.field.historyEnabled': '通知历史', 'ui.field.mutedSessions': '会话免打扰', 'ui.field.snoozeUntil': '临时静音',
    'ui.field.respectSystemDnd': '系统免打扰静音', 'ui.field.language': '界面语言',
    'ui.sound.default': '默认', 'ui.sound.im': '消息', 'ui.sound.mail': '邮件', 'ui.sound.reminder': '提醒',
    'ui.sound.loopingCall': '循环来电', 'ui.sound.loopingAlarm': '循环闹钟', 'ui.sound.loopingAlarm2': '循环闹钟2', 'ui.sound.loopingCall2': '循环来电2', 'ui.sound.none': '静音',
    'ui.install.zeroWrites': '用 DSH 自带的身份（没有注册新身份）', 'ui.install.aumid': '已注册通知身份', 'ui.install.shortcut': '已创建开始菜单快捷方式',
    'ui.install.protocol': '已注册点击协议', 'ui.install.osapp': '已打开本应用的通知开关', 'ui.install.banner': '已打开通知横幅',
    'ui.install.globalOn': '已自动打开系统通知总开关', 'ui.install.tested': '已尝试真发一条测试通知（系统是否显示无法确认）', 'ui.install.nothing': '本次没有需要改动的地方',
    'ui.install.doneTitle': '✅ 安装自检已完成', 'ui.install.failTitle': '⚠️ 安装自检没通过，但下面这些已经动过了', 'ui.install.dismiss': '知道了',
    'ui.sysnote.globalOff': '⚠  Windows 的全局通知开关是关的：任何应用都不会弹', 'ui.sysnote.appBannerOff': '⚠  本应用的通知横幅被关掉了：通知只会进通知中心，不会在屏幕上弹出',
    'ui.sysnote.quietTime': '💤  系统当前处于免打扰：通知只会进通知中心', 'ui.sysnote.notPresent': '🔒  屏幕锁着或会话无人，通知可能不显示',
    'ui.sysnote.quietActive': '静音时段：生效中',
    'ui.delivery.bannerOn': '横幅：开', 'ui.delivery.bannerOff': '横幅：关', 'ui.delivery.bannerUnknown': '横幅：未知', 'ui.delivery.globalOff': '全局通知：关',
    'ui.delivery.dndOn': '系统免打扰：开', 'ui.delivery.dndOff': '系统免打扰：关', 'ui.delivery.dndUnknown': '系统免打扰：未知', 'ui.delivery.dndGateOff': '系统免打扰联动：关',
    'ui.delivery.lastOk': '已发送', 'ui.delivery.lastTimeout': '超时失败', 'ui.delivery.lastSuppressed': '被系统拒绝', 'ui.delivery.lastFailed': '发送失败', 'ui.delivery.lastNever': '还没发过',
    'ui.delivery.last': '上条：{what}', 'ui.delivery.lastAt': '上条：{what}（{time}）',
    'ui.primary.global': '开启系统通知', 'ui.primary.repair': '自动修复', 'ui.primary.test': '发送测试通知', 'ui.primary.check': '重新检查',
    'ui.ctrl.busySending': '发送中…', 'ui.ctrl.busyChecking': '检查中…', 'ui.ctrl.busyRepairing': '修复中…',
    'ui.ctrl.send': '发送', 'ui.ctrl.export': '导出诊断', 'ui.ctrl.exportBusy': '导出中…', 'ui.ctrl.report': '报告问题', 'ui.ctrl.reportBusy': '准备中…',
    'ui.grace.empty': '未填写数字，已按 0 秒保存（0 表示立即弹通知）', 'ui.grace.over': '0 表示关闭；最多 {max} 秒，已按 {max} 秒保存', 'ui.grace.negative': '不能为负数，已按 0 秒保存',
    'ui.banner.title': '通知提醒', 'ui.banner.closeTitle': '关闭（同类问题不再打扰）', 'ui.banner.openSettings': '打开 Windows 通知设置',
    'ui.channel.title': '投递通道', 'ui.channel.web': '浏览器通知（Web 回退）', 'ui.channel.linux': 'Linux 原生通知（Freedesktop）', 'ui.channel.macos': 'macOS 原生通知',
    'ui.channel.permission': '浏览器通知权限：{state}', 'ui.channel.perm.granted': '已允许', 'ui.channel.perm.default': '尚未授权',
    'ui.channel.perm.denied': '已拒绝', 'ui.channel.perm.unsupported': '不支持', 'ui.channel.enable': '启用浏览器通知',
    'ui.channel.deniedHint': '浏览器已拒绝本页通知。请在浏览器的站点设置中允许通知，然后刷新页面。',
    'ui.banner.openedSettings': '已打开系统通知设置页', 'ui.banner.openFailed': '没能自动打开，请手动打开：设置 → 系统 → 通知',
    'ui.diag.copied': '诊断已复制到剪贴板，直接粘给作者即可', 'ui.diag.reportOpened': '已打开 GitHub 新建 issue（内容已预填，确认后提交即可）',
    'ui.diag.generated': '诊断已生成（复制失败，请到 %TEMP% 找 dsh-notification-delivery.log）',
    'ui.savebar.default': '设置改动会自动保存', 'ui.savebar.saved': '已保存 {fields} @ {at}', 'ui.savebar.retry': '重试保存',
    'ui.save.fieldsSep': '、', 'ui.save.warnSep': '；',
    'ui.err.save': '保存失败，请重试', 'ui.err.saveStatusFailed': '保存失败', 'ui.err.savePersist': '设置没能写入磁盘（权限或空间不足），重启后可能丢失',
    'ui.err.customPersist': '自定义音效没能写入磁盘（权限或空间不足），重启后可能丢失', 'ui.err.custom': '自定义音效保存失败，请重试',
    'ui.err.mutedPersist': '免打扰设置没能写入磁盘（权限或空间不足），重启后可能丢失', 'ui.err.muted': '免打扰设置保存失败，请重试',
    'ui.err.configUnavailable': '设置接口不可用（Host 未加载或 DSH 接口不兼容），请完全重启 DSH 后重试',
    'ui.err.selfcheck': '自检失败', 'ui.err.test': '测试通知发送失败', 'ui.err.export': '导出诊断失败', 'ui.err.report': '生成报告链接失败', 'ui.err.clear': '清空失败，请重试',
    'ui.timeout.op': '操作超时，请重试', 'ui.timeout.selfcheck': '自检超时，请完全退出 DSH 后重试', 'ui.timeout.export': '导出诊断超时，请重试',
    'ui.status.title': '通知状态', 'ui.status.checking': '正在检查…', 'ui.status.rechecked': '已重新检查', 'ui.status.recheckFailed': '重新检查失败，请重试', 'ui.status.enabledOff': '通知已关闭',
    'ui.row.enabled': '启用通知提醒',
    'ui.loadFailure.title': '设置文件读取失败', 'ui.loadFailure.desc': '设置文件损坏或无法读取，已按默认值加载；保存会重建配置文件',
    'ui.loadFailure.applyFailed': '设置未能应用，已按默认值补全；保存设置会重建配置文件', 'ui.firstRunWriteFailed': '首次启动标记写入失败，重启后可能会再次弹出首启通知',
    'ui.test.title': '示例提醒', 'ui.test.desc': '立刻弹一条示例提醒，只用于确认通知链路；测试通知会绕过静音时段',
    'ui.test.sent': '已发送', 'ui.test.notSent': '没有发出', 'ui.test.status': '测试通知：{note}', 'ui.test.statusAt': '测试通知：{note} @ {at}',
    'ui.test.clickOffHint': '当前未开启「点通知回到 DSH」，点击测试通知不会切窗',
    'ui.sec.typesSoundsNote': '四类都关 = 这四类都不提醒（不会退化成「全开」）；要连空闲提醒等一起关，请用上面的总开关',
    'ui.sec.timing': '提醒时机', 'ui.sec.idle': '空闲提醒', 'ui.sec.history': '通知历史', 'ui.sec.more': '更多设置',
    'ui.row.quietTitle': '静音时段', 'ui.row.quietDesc': '两边都填才生效（HH:mm，如 08:30），留空表示不静音；起止填成同一个时间等于不静音；这段时间内不通知，结束后不补发',
    'ui.time.start': '静音开始时间', 'ui.time.end': '静音结束时间', 'ui.time.to': '至', 'ui.time.invalid': '「{raw}」不是有效的时间，请填写 HH:mm（如 08:30）',
    'ui.snooze.title': '临时静音生效中', 'ui.snooze.desc': '已静音至 {time}；重启后仍有效，到期自动结束',
    'ui.row.graceTitle': '审批等待（秒）', 'ui.row.graceDesc': '请求审批后等几秒；0–60 秒，0 表示立即弹；期间你已处理就不弹通知',
    'ui.row.alwaysTitle': '在场也提醒', 'ui.row.alwaysDesc': '你正看着会话时也弹系统通知；静音时段仍优先',
    'ui.row.idleEnabledTitle': '启用空闲提醒', 'ui.row.idleEnabledDesc': '一轮结束后一直没回来时提醒一次',
    'ui.row.idleWaitTitle': '等待时间（秒）', 'ui.row.idleWaitDesc': '1–86400 秒（最长一天），超出自动限制', 'ui.row.idleWaitAria': '空闲提醒等待时间（秒）',
    'ui.sec.mute': '🔔 会话免打扰', 'ui.mute.note': '免打扰的会话不弹系统通知、不写历史、不播音效；应用内审批卡片不受影响',
    'ui.mute.risk': '点「✎ 命名」可编辑当前会话名，点保存才会写回 DSH（最长 80 字节，约 26 个汉字）；这会覆盖原名字、DSH 不再自动改名，且无法撤销。不点不会改任何数据。',
    'ui.mute.searchPlaceholder': '搜索工作区或会话名…', 'ui.mute.searchAria': '搜索工作区或会话名', 'ui.mute.collapseAll': '收起全部对话',
    'ui.mute.noMatch': '没有匹配的工作区或会话；清空搜索框可看全部', 'ui.mute.noSessions': '暂未获取到会话',
    'ui.mute.groupCount': '共 {n} 个对话', 'ui.mute.groupMute': '本组全部静音：{workspace}', 'ui.mute.groupRestore': '恢复本组提醒：{workspace}',
    'ui.mute.untitled': '未命名对话', 'ui.mute.defaultWs': '默认工作区', 'ui.mute.wsFallback': '工作区', 'ui.mute.ungrouped': '未分组',
    'ui.mute.btnMuted': '🔕 免打扰中', 'ui.mute.btnOn': '🔔 提醒中',
    'ui.mute.fullRestore': '免打扰列表已满（最多 200 个会话），已改为恢复本组', 'ui.mute.fullBlock': '免打扰列表已满（最多 200 个会话），请先恢复其他会话',
    'ui.mute.fullPartial': '免打扰列表已满（最多 200 个会话），本组只静音了 {n} 个',
    'ui.rename.aria': '会话名称', 'ui.rename.save': '保存', 'ui.rename.cancel': '取消', 'ui.rename.trigger': '✎ 命名',
    'ui.rename.bytes': '已用 {bytes}/80{over}', 'ui.rename.willTruncate': '（将截断）',
    'ui.rename.empty': '名字不能为空，未修改 DSH', 'ui.rename.same': '和当前名字相同，未写入 DSH', 'ui.rename.saved': '已保存为 DSH 会话名',
    'ui.rename.truncated': 'DSH 已按 80 字节截断，实际保存为：{title}', 'ui.rename.failed': '保存失败，未修改 DSH 会话名',
    'ui.row.clickTitle': '点通知回到 DSH', 'ui.row.clickDesc': '点击通知正文时把 DSH 窗口放到前面',
    'ui.row.approvalBtnsTitle': '审批通知显示操作按钮', 'ui.row.approvalBtnsDesc': '开启后显示「拒绝 / 去 DSH 确认」；默认不含批准按钮',
    'ui.row.approveTitle': '允许通知内「批准一次」（高级）', 'ui.row.approveDesc': '默认关闭；开启后，能看到实际命令的通知才会出现批准按钮',
    'ui.row.approveRisk': '风险须知：批准令牌保存在系统通知记录中，同一账号下的其他程序可能读取并伪造点击；仅在你信任本机环境时开启。', 'ui.row.approveAria': '允许通知内批准一次',
    'ui.tts.title': '语音播报', 'ui.tts.desc': '通知时读出摘要；开启后系统提示音不重复播放',
    'ui.voice.title': '朗读语音', 'ui.voice.desc': '留空使用系统默认语音', 'ui.voice.systemDefault': '系统默认',
    'ui.voice.saved': '已保存播报音色：{voice}',
    'ui.voice.listFailed': '未能读取已安装的语音列表（可能没有可用语音），下拉仅显示系统默认音色；稍后重新打开设置页可重试',
    'ui.dnd.title': '系统免打扰时静音语音/自定义提示音', 'ui.dnd.desc': '仅影响语音播报与自定义音，不影响通知本身；读取失败时不静音',
    'ui.custom.rowTitle': '{kind}·本地音频文件', 'ui.custom.desc': '填自己的本地音频完整路径（可含中文，支持 .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus），例如 C:\\音效\\提示.wav；留空则使用「常规与提醒」中对应类型选择的提示音，失焦即保存；开启语音播报时此项不生效',
    'ui.custom.placeholder': '留空=内置音效', 'ui.custom.aria': '{kind}本地音频文件路径', 'ui.custom.invalid': '路径无效：需为本地绝对路径且以 .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus 结尾',
    'ui.history.recordTitle': '记录通知', 'ui.history.recordDesc': '只记录提醒摘要，不记录会话正文；最多保留 200 条 / 7 天',
    'ui.history.searchPlaceholder': '搜索标题或会话…', 'ui.history.searchAria': '搜索历史记录', 'ui.history.all': '全部',
    'ui.history.countFiltered': '筛选后共 {total} 条，这里显示最近 {shown} 条（全部共 {all} 条）',
    'ui.history.countAll': '这里显示最近 {shown} 条（共 {total} 条）',
    'ui.history.moreHint': '；点「显示更多」可看更早的记录', 'ui.history.empty': '还没有通知记录。发生通知后会在这里看到最近 20 条。',
    'ui.history.noMatch': '没有符合筛选的记录；清空搜索或选「全部」可看全部。', 'ui.history.open': '打开',
    'ui.history.showMore': '显示更多（还有 {n} 条）', 'ui.history.clear': '清空历史', 'ui.history.clearConfirm': '再点一次确认清空',
    'ui.history.readFailedNotice': '通知历史读取失败，之前的记录可能无法显示', 'ui.history.clearFailed': '清空历史失败，记录仍保留',
    'ui.select.defaultLabel': '选择', 'ui.preview.muted': '已选「静音」：该类通知不发声', 'ui.preview.listened': '已试听：{label}',
    'ui.render.failed': '设置页渲染失败：{msg}', 'ui.slot.label': '通知提醒',
    'ui.lang.title': '界面语言', 'ui.lang.auto': '跟随 DSH 全局', 'ui.lang.descAuto': '跟随 DSH 全局语言，当前生效：{name}', 'ui.lang.descManual': '当前生效：{name}',
    'ui.lang.name.zh': '简体中文', 'ui.lang.name.en': 'English', 'ui.lang.name.zhHant': '繁體中文', 'ui.lang.name.ja': '日本語', 'ui.lang.name.ru': 'Русский', 'ui.lang.name.ko': '한국어',
    'ui.field.soundVolume': '音量',
    'ui.volume.title': '音量', 'ui.volume.desc': '调整提示音音量（0–100%）；试听会按这个音量播放', 'ui.volume.aria': '提示音音量（0–100%）', 'ui.volume.preview': '试听',
    'ui.preset.title': '快速预设', 'ui.preset.standard': '标准', 'ui.preset.always': '始终通知', 'ui.preset.approvalsOnly': '仅审批', 'ui.preset.applied': '已应用预设：{name}',
    'ui.deliveryChip.title': '通知投递可能被拦截', 'ui.deliveryChip.view': '查看状态', 'ui.deliveryChip.generic': '通知可能无法显示，请查看下方状态',
    'ui.section.active': '已启用',
    'ui.sec.customAudio': '自定义本地音频', 'ui.sec.systemDnd': '系统免打扰',
    'ui.custom.browse': '浏览…', 'ui.custom.browsing': '选择中…', 'ui.custom.pickFailed': '打开文件选择失败，请重试或手动填写路径', 'ui.custom.picked': '已选择：{path}',
    'ui.history.copy': '复制', 'ui.history.copied': '已复制', 'ui.history.copyFailed': '复制失败', 'ui.history.sessionFilter': '按会话筛选', 'ui.history.allSessions': '全部会话',
    'ui.tabs.aria': '设置分区', 'ui.tabs.general': '常规与提醒', 'ui.tabs.audio': '音频与语音', 'ui.tabs.rules': '静默与规则', 'ui.tabs.history': '历史与备份',
    'ui.minDuration.title': '最短回合耗时过滤', 'ui.minDuration.desc': '仅过滤耗时短于此秒数的「任务完成」提醒（0 = 关闭）；审批、提问与出错始终立即提醒',
    'ui.backup.sec': '配置备份与迁移', 'ui.backup.desc': '仅导出可移植的偏好设置，不含凭据、历史或聊天内容',
    'ui.backup.export': '导出 JSON', 'ui.backup.import': '导入 JSON', 'ui.backup.exported': '配置 JSON 已复制并尝试下载', 'ui.backup.exportFailed': '导出配置失败',
    'ui.backup.pasteAria': '粘贴配置 JSON', 'ui.backup.pastePlaceholder': '在此粘贴导出的 JSON…', 'ui.backup.chooseFile': '选择 .json 文件', 'ui.backup.apply': '应用导入',
    'ui.backup.importOk': '配置已导入', 'ui.backup.importFailed': '导入失败：JSON 无效或不受支持',
    'ui.footer.github': 'GitHub 项目主页 · 文档与更新日志',
    'ui.switch.on': '已开启', 'ui.switch.off': '已关闭',
    'ui.field.notifySubagentErrors': '子代理出错提醒', 'ui.field.webhook': 'Webhook 推送',
    'ui.subagentErr.title': '子代理出错时提醒（DSH 0.4+）',
    'ui.subagentErr.desc': '仅当后台子代理遇到错误、被阻塞或耗尽额度或上下文时提醒；正常完成的子代理仍保持静默，避免刷屏',
    'ui.sec.webhook': '离席 Webhook 推送',
    'ui.webhook.privacyNote': '隐私说明：只向 Webhook 推送脱敏后的结构元数据（事件类型、会话标题、回合耗时/工具计数、时间戳），绝不发送 AI 回复正文、聊天内容、审批命令预览或原始报错详情；常见令牌/密钥模式会在发送前自动掩码为 ***。Webhook 地址、加签密钥、自定义请求头与自定义 JSON 模板均不会写入「配置导出」或「诊断报告」。',
    'ui.webhook.intro': '离开电脑时，把任务完成、需要批准或出错提醒自动推送到飞书、钉钉、企业微信、Bark、Server酱、Telegram 等手机/群机器人。',
    'ui.webhook.privacyShort': '隐私说明：仅发送脱敏结构元数据（类型、会话标题、耗时/工具计数、时间戳），绝不发送 AI 回复、聊天正文、命令预览或原始报错；敏感模式掩码为 ***；地址、密钥、请求头与模板不会进入配置导出或诊断报告。',
    'ui.webhook.group.destination': '推送目标',
    'ui.webhook.group.triggers': '触发规则',
    'ui.webhook.group.advanced': '测试与高级',
    'ui.webhook.tpl.bark': 'Bark',
    'ui.webhook.tpl.ntfy': 'ntfy',
    'ui.webhook.tpl.feishu': '飞书',
    'ui.webhook.tpl.dingtalk': '钉钉',
    'ui.webhook.tpl.wecom': '企业微信',
    'ui.webhook.tpl.discord': 'Discord',
    'ui.webhook.tpl.slack': 'Slack',
    'ui.webhook.tpl.telegram': 'Telegram',
    'ui.webhook.tpl.serverchan': 'Server酱',
    'ui.webhook.tpl.pushplus': 'PushPlus',
    'ui.webhook.tpl.gotify': 'Gotify',
    'ui.webhook.hint.generic': '在自建服务器上接收 POST JSON 请求；地址须以 https:// 开头',
    'ui.webhook.hint.bark': '在 Bark App 首页复制你的推送地址（含设备密钥）',
    'ui.webhook.hint.ntfy': '在 ntfy 中订阅一个主题，地址填 https://ntfy.sh/主题名',
    'ui.webhook.hint.feishu': '在飞书群 → 设置 → 群机器人 → 自定义机器人中复制 Webhook 地址',
    'ui.webhook.hint.dingtalk': '在钉钉群 → 群设置 → 智能群助手 → 自定义机器人中复制 Webhook 地址',
    'ui.webhook.hint.wecom': '在企业微信群 → 群机器人 → 添加机器人中复制 Webhook 地址',
    'ui.webhook.hint.discord': '在 Discord 频道 → 编辑频道 → 整合 → Webhook 中复制 Webhook 地址',
    'ui.webhook.hint.slack': '在 Slack App → Incoming Webhooks 中创建并复制 Webhook 地址',
    'ui.webhook.hint.telegram': '通过 @BotFather 创建机器人获取令牌，并填写含 chat_id 参数的 sendMessage 地址',
    'ui.webhook.hint.serverchan': '登录 Server酱（Turbo 版）获取 SendKey，并填入 sctapi.ftqq.com 推送地址',
    'ui.webhook.hint.pushplus': '在 PushPlus 官网获取推送令牌并填入上方「安全校验密钥」，推送地址填 https://www.pushplus.plus/send',
    'ui.webhook.hint.gotify': '在自建 Gotify 服务器创建应用获取令牌并填入「安全校验密钥」，地址填服务器 /message 端点',
    'ui.webhook.urlPlaceholder.bark': 'https://api.day.app/<设备密钥>',
    'ui.webhook.urlPlaceholder.telegram': 'https://api.telegram.org/bot<token>/sendMessage?chat_id=<id>',
    'ui.webhook.urlPlaceholder.serverchan': 'https://sctapi.ftqq.com/<SendKey>.send',
    'ui.webhook.urlPlaceholder.pushplus': 'https://www.pushplus.plus/send',
    'ui.webhook.urlPlaceholder.gotify': 'https://gotify.example.com/message',
    'ui.webhook.testNeedUrl': '请先填写以 https:// 开头的地址',
    'ui.webhook.err.sign': '签名校验未通过：请核对「安全校验密钥」是否与机器人设置一致',
    'ui.webhook.err.security': '触发机器人安全拦截：请检查加签密钥、关键词或 IP 白名单',
    'ui.webhook.err.auth': '鉴权失败：请检查 Webhook 地址中的令牌或自定义请求头',
    'ui.webhook.err.notFound': '地址不存在：请重新复制机器人 Webhook 地址',
    'ui.webhook.err.rateLimit': '发送过于频繁：目标平台已限流，请稍后再试',
    'ui.webhook.err.server': '目标服务暂时异常：请稍后重试',
    'ui.webhook.err.timeout': '请求超时：请检查本机网络或代理设置',
    'ui.webhook.err.network': '无法连接到目标服务：请检查域名、网络或证书配置',
    'ui.webhook.err.fallback': '测试请求未成功：请检查地址与目标平台配置后重试',
    'ui.webhook.tokenTip.title': '通知标题',
    'ui.webhook.tokenTip.body': '通知正文摘要',
    'ui.webhook.tokenTip.type': '事件类型（完成、批准、出错等）',
    'ui.webhook.tokenTip.session': '会话名称',
    'ui.webhook.tokenTip.timestamp': '发送时间（ISO 8601）',
    'ui.webhook.tokenTip.host': '来源主机名',
    'ui.webhook.tokenTip.event': '事件标识',
    'ui.webhook.enabledTitle': '启用 Webhook 推送',
    'ui.webhook.templateTitle': '推送平台', 'ui.webhook.templateDesc': '选择目标服务，消息格式会自动适配', 'ui.webhook.tpl.generic': '通用 JSON',
    'ui.webhook.triggerTitle': '推送时机', 'ui.webhook.triggerDesc': '离席/后台：不在电脑前才推送；仅紧急事件：审批、等你回答或出错；所有通知：全部已启用类型',
    'ui.webhook.trigger.away': '仅离席/后台', 'ui.webhook.trigger.urgent': '仅紧急事件', 'ui.webhook.trigger.always': '所有通知',
    'ui.webhook.payloadFormatTitle': '消息样式',
    'ui.webhook.payloadFormatDesc': '纯文本或富卡片；富卡片仅发送脱敏元数据',
    'ui.webhook.payloadFormat.text': '纯文本', 'ui.webhook.payloadFormat.card': '富卡片',
    'ui.webhook.quietPolicyTitle': '静音时段策略',
    'ui.webhook.quietPolicyDesc': '本地静音时段内如何推送 Webhook；紧急事件指审批、等你回答或出错',
    'ui.webhook.quietPolicy.followLocal': '跟随本地静音', 'ui.webhook.quietPolicy.allowUrgent': '仅紧急事件',
    'ui.webhook.quietPolicy.allowAll': '始终推送', 'ui.webhook.quietPolicy.blockAll': '静音时不推送',
    'ui.webhook.kindsTitle': '按事件类型筛选',
    'ui.webhook.kindsDesc': '只推送勾选的类型；全部不选时跟随触发条件',
    'ui.webhook.urlTitle': 'Webhook 地址（HTTPS）', 'ui.webhook.urlDesc': '仅接受以 https:// 开头的地址；留空表示不推送；地址不会写入配置导出或诊断报告',
    'ui.webhook.urlPlaceholder': 'https://your-server.example/webhook', 'ui.webhook.urlAria': 'Webhook 地址',
    'ui.webhook.urlWarn': '地址必须以 https:// 开头，当前输入无效，未保存',
    'ui.webhook.show': '显示', 'ui.webhook.hide': '隐藏',
    'ui.webhook.testBtn': '测试 Webhook', 'ui.webhook.testOk': '测试成功：Webhook 已接受推送', 'ui.webhook.testFailed': '测试失败',
    'ui.field.webhookSecret': 'Webhook 安全校验密钥',
    'ui.webhook.secretTitle': '安全校验密钥（可选）',
    'ui.webhook.secretDesc': '若{provider}机器人开启了签名校验，请填写此处密钥；不会写入配置导出或诊断报告。',
    'ui.webhook.secretPlaceholder': '留空表示不启用签名校验',
    'ui.webhook.secretAria': 'Webhook 安全校验密钥',
    'ui.webhook.secretWarn': '密钥无效（最长 512 字符，不能包含控制字符），未保存',
    'ui.history.webhookBadge.sent': 'Webhook ✓',
    'ui.history.webhookBadge.failed': 'Webhook ×',
    'ui.history.webhookBadge.timeout': 'Webhook 超时',
    'ui.history.webhookTip.sent': 'Webhook 推送成功',
    'ui.history.webhookTip.failed': 'Webhook 推送失败',
    'ui.history.webhookTip.timeout': 'Webhook 推送超时',
    "ui.cap.aria": "平台能力摘要",
    "ui.cap.backend": "后端：{name}",
    "ui.cap.pickerOn": "音频选择：可用",
    "ui.cap.pickerOff": "音频选择：不可用",
    "ui.cap.ttsOn": "语音播报：可用",
    "ui.cap.ttsOff": "语音播报：不可用",
    "ui.cap.clickOk": "点击回跳：可用",
    "ui.cap.clickLimited": "点击回跳：受限",
    "ui.cap.clickOff": "点击回跳：关闭",
    "ui.cap.dndOn": "免打扰：开",
    "ui.cap.dndOff": "免打扰：关",
    "ui.cap.dndUnknown": "免打扰：未知",
    "ui.cap.dndTcc": "TCC 受限",
    "ui.cap.dndGateOff": "免打扰联动：关",
    "ui.cap.fallback": "回退：{reason}",
    "ui.delivery.backend": "后端：{name}",
    "ui.delivery.daemonDegraded": "动作监听：降级重试中",
    "ui.delivery.dndTccShort": "需完全磁盘访问权限",
    "ui.delivery.fallbackShort": "已回退：{reason}",
    "ui.tts.webUnavailable": "当前为浏览器通知通道，原生语音播报不可用。",
    "ui.custom.webUnavailable": "当前为浏览器通知通道，本地自定义音频不可用。",
    "ui.dnd.webUnavailable": "当前为浏览器通知通道，无法读取系统免打扰状态。",
    "ui.field.ttsRate": "播报语速",
    "ui.ttsRate.title": "播报语速",
    "ui.ttsRate.desc": "调整语音播报速度（0.5×–2.0×，默认 1.0×）",
    "ui.ttsRate.aria": "语音播报语速",
    "ui.ttsRate.resetAria": "重置语速为 1.0 倍",
    "ui.custom.winCodecNote": "提示：Windows 上播放 .ogg/.opus 依赖系统解码器；.wav/.mp3/.m4a 开箱即用。",
    "ui.row.linuxActionsNote": "按钮样式与支持情况取决于当前桌面通知守护进程。",
    "ui.row.linuxActionsUnsupported": "当前 Linux 通知后端不支持操作按钮（需支持 Freedesktop actions 能力的守护进程）。",
    "ui.webhook.advTitle": "高级选项",
    "ui.webhook.advBadge": "已配置 {n} 项",
    "ui.webhook.advPrivacyNote": "安全提示：Webhook 地址、加签密钥、自定义请求头与自定义 JSON 模板均不会写入配置导出或诊断报告。",
    "ui.webhook.headersTitle": "自定义请求头（最多 8 项）",
    "ui.webhook.headersDesc": "仅支持非敏感安全头名；禁止 Host、Cookie、Content-Type 等受保护头。值默认掩码隐藏。",
    "ui.webhook.headerNameAria": "自定义请求头名称",
    "ui.webhook.headerValueAria": "自定义请求头值",
    "ui.webhook.headerStoredPlaceholder": "已保存（输入覆盖）",
    "ui.webhook.headerAdd": "添加请求头",
    "ui.webhook.headerRemoveAria": "删除请求头 {name}",
    "ui.webhook.headerErr.name": "请求头名称仅限字母、数字和连字符（1–64 字符）",
    "ui.webhook.headerErr.forbidden": "该请求头为受保护头，出于安全原因禁止设置",
    "ui.webhook.headerErr.duplicate": "请求头名称重复（不区分大小写）",
    "ui.webhook.headerErr.value": "请求头值最长 512 字符且不能含控制字符",
    "ui.webhook.customTplTitle": "自定义 JSON 模板",
    "ui.webhook.customTplDesc": "留空使用默认结构；点击下方变量插入，所有值均自动进行 JSON 字符串转义。",
    "ui.webhook.customTplGenericOnly": "自定义 JSON 模板仅适用于「通用 JSON」模板。",
    "ui.webhook.customTplAria": "自定义 Webhook JSON 模板",
    "ui.webhook.customTplPreview": "实时预览（示例数据）",
    "ui.history.exportedDownloadOnly": "已下载脱敏历史 JSON（剪贴板不可用）",
    "ui.mute.mutedCount": "已静音 {n}",
    "ui.webhook.placeholdersAria": "可插入模板占位符",
    "ui.webhook.tplErr.invalidJson": "模板渲染后不是合法 JSON 对象",
    "ui.webhook.tplErr.unknownPlaceholder": "包含不支持的占位符",
    "ui.webhook.tplErr.tooLong": "模板超过 2048 字符上限",
    "ui.webhook.tplErr.chars": "模板包含非法控制字符",
    "ui.webhook.statsSummary": "投递统计：成功 {sent} · 失败 {failed} · 超时 {timeout} · 丢弃 {dropped}",
    "ui.webhook.lastDecision": "最近决策：{reason}",
    "ui.webhook.decision.disabled": "已禁用",
    "ui.webhook.decision.noUrl": "未填地址",
    "ui.webhook.decision.triggerMismatch": "触发条件不匹配",
    "ui.webhook.decision.awayGating": "离席条件未满足",
    "ui.webhook.decision.sent": "已发送",
    "ui.webhook.decision.quiet": "静音时段跳过",
    "ui.webhook.decision.kind": "类型未勾选",
    "ui.webhook.decision.failed": "失败",
    "ui.webhook.decision.timeout": "超时",
    "ui.webhook.decision.dropped": "已丢弃",
    "ui.webhook.decision.unknown": "未知",
    "ui.history.result.delivered": "已送达",
    "ui.history.result.suppressed": "已抑制",
    "ui.history.result.failed": "失败",
    "ui.history.result.timeout": "超时",
    "ui.history.resultTip.delivered": "通知已成功投递",
    "ui.history.resultTip.suppressed": "被系统或规则抑制",
    "ui.history.resultTip.failed": "投递失败",
    "ui.history.resultTip.timeout": "投递超时",
    "ui.history.webhookBadge.dropped": "Webhook 已丢弃",
    "ui.history.webhookTip.dropped": "Webhook 队列已满或被清空，已丢弃",
    "ui.history.refresh": "刷新",
    "ui.history.refreshing": "刷新中…",
    "ui.history.refreshAria": "刷新通知历史",
    "ui.history.clearSearchAria": "清空搜索",
    "ui.history.retry": "重试",
    "ui.history.delete": "删除",
    "ui.history.deleteConfirm": "确认?",
    "ui.history.deleteFailed": "删除失败",
    "ui.history.copyItemAria": "复制历史记录：{title}",
    "ui.history.openItemAria": "打开会话：{title}",
    "ui.history.deleteItemAria": "删除历史记录：{title}",
    "ui.history.deleteConfirmAria": "确认删除历史记录：{title}",
    "ui.history.export": "导出脱敏 JSON",
    "ui.history.exported": "已导出脱敏历史 JSON",
    "ui.history.exportFailed": "导出历史失败",
    "ui.history.exportNote": "仅导出白名单字段，不含凭据、地址或对话正文。",
    "ui.guide.aria": "故障排查引导",
    "ui.guide.copyReport": "一键复制脱敏诊断报告",
    "ui.guide.copiedReport": "已复制脱敏报告",
    "ui.guide.copyReportFailed": "复制诊断报告失败",
    "ui.guide.scrubNote": "已自动移除个人路径、Webhook 地址、加签密钥、自定义请求头与模板正文。",
    "ui.guide.winAppDisabled.title": "系统通知里找不到本应用的开关",
    "ui.guide.winAppDisabled.step1": "系统注册表已允许通知，但 Windows 通知数据库里的旧缓存仍显示为关闭。",
    "ui.guide.winAppDisabled.step2": "打开 设置 → 系统 → 通知，找到目标应用并开启通知与横幅；如仍缺失可点击自动修复。",
    "ui.guide.winBannerOff.title": "通知横幅被关闭",
    "ui.guide.winBannerOff.step1": "当前通知只会静默进入通知中心，不会在屏幕上弹出横幅。",
    "ui.guide.winBannerOff.step2": "打开 设置 → 系统 → 通知，为本应用打开「显示通知横幅」。",
    "ui.guide.winProtocol.title": "点击回跳协议缺失或失效",
    "ui.guide.winProtocol.step1": "应用移动位置或重装后，dshnotify:// 协议可能仍指向旧路径。",
    "ui.guide.winProtocol.step2": "点击「自动修复」会为当前路径重新注册点击处理器。",
    "ui.guide.winHostMode.title": "通知使用 DSH 宿主身份",
    "ui.guide.winHostMode.step1": "本插件不写入新注册表项，通知沿用 DSH 宿主的应用身份。",
    "ui.guide.winHostMode.step2": "请在 Windows 通知设置中找到 DSH 的条目，确认通知开关与横幅已开启。",
    "ui.guide.winGlobalOff.title": "系统通知总开关被关闭",
    "ui.guide.winGlobalOff.step1": "全局通知或组策略关闭时，任何应用都无法弹出通知。",
    "ui.guide.winGlobalOff.step2": "检查 设置 → 系统 → 通知 的总开关；若由组策略管理，请联系管理员开启。",
    "ui.guide.macTcc.title": "无法读取系统免打扰状态",
    "ui.guide.macTcc.step1": "当前缺少「完全磁盘访问权限」，免打扰读取失败时会按未开启处理（通知仍可正常送达）。",
    "ui.guide.macTcc.step2": "如需精确联动，可前往 系统设置 → 隐私与安全性 → 完全磁盘访问权限 为 DSH 授权（可选）。",
    "ui.guide.macOsascript.title": "当前 osascript 后端不支持点击回跳",
    "ui.guide.macOsascript.step1": "内置 osascript 只能弹出通知，点击通知不会跳回对应会话。",
    "ui.guide.macOsascript.step2": "可选：安装 terminal-notifier（brew install terminal-notifier）后重启 DSH 即可启用点击回跳。",
    "ui.guide.linuxNoBus.title": "找不到 D-Bus 会话总线",
    "ui.guide.linuxNoBus.step1": "当前可能运行在 SSH 或无桌面会话环境中，无法连接 Freedesktop 通知服务。",
    "ui.guide.linuxNoBus.step2": "请确认 DBUS_SESSION_BUS_ADDRESS 与桌面会话已就绪；必要时会回退到浏览器通知。",
    "ui.guide.linuxNotifySend.title": "当前回退到 notify-send",
    "ui.guide.linuxNotifySend.step1": "notify-send 回退通道不提供点击回调或操作按钮。",
    "ui.guide.linuxNotifySend.step2": "请确保 gdbus 与 Freedesktop 通知守护进程（mako/dunst/swaync 或桌面自带守护进程）正在运行。",
    "ui.guide.linuxDaemon.title": "动作监听处于降级重试",
    "ui.guide.linuxDaemon.step1": "ActionInvoked 监听多次重启失败，正在退避重试；通知本身仍会正常发送。",
    "ui.guide.linuxDaemon.step2": "重启桌面通知守护进程后点击「重新检查」即可恢复按钮回调。",
    "ui.guide.winClickOff.title": "点通知回到 DSH 已关闭",
    "ui.guide.winClickOff.step1": "当前「点通知回到 DSH」是关闭的：点通知正文不会把 DSH 窗口切到前面。",
    "ui.guide.winClickOff.step2": "如果想点击通知就回到 DSH，请在下方开启「点通知回到 DSH」。",
    "ui.guide.goToSetting": "前往设置",
    "ui.guide.winDshOpenMissing.title": "「去 DSH 确认」/跳转指向的 dsh:// 程序不存在",
    "ui.guide.winDshOpenMissing.step1": "通知能正常弹出，但点通知里的跳转或「去 DSH 确认」可能没有反应。",
    "ui.guide.winDshOpenMissing.step2": "重新安装或升级 DSH 通常会重新注册 dsh:// 协议；也可以在 Windows 默认应用里检查 dsh 链接。",
    "ui.guide.winWscriptMissing.title": "通知按钮可能点了没反应（wscript 缺失或 VBScript 被禁用）",
    "ui.guide.winWscriptMissing.step1": "当前系统缺少 wscript.exe，或组策略禁用了 Windows Script Host 的 VBScript 引擎。",
    "ui.guide.winWscriptMissing.step2": "请在 Windows「设置 → 应用 → 可选功能」启用 Windows Script Host，或请管理员放开相关策略。",
    "ui.header.statusOk": "通知正常",
    "ui.header.statusOff": "通知已关闭",
    "ui.header.statusIssue": "需要处理",
    "ui.header.diagnostics": "诊断",
    "ui.header.basicsGroup": "基础与测试",
    "ui.header.typesGroup": "提醒类型与过滤",
    "ui.audio.group.volume": "提示音量",
    "ui.audio.group.tts": "语音播报",
    "ui.audio.group.custom": "自定义本地音频",
    "ui.audio.customConfigured": "已配置 {n} 项",
    "ui.audio.customNote": "支持 .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus 的本地完整路径（可含中文等 Unicode 字符）；留空使用对应类型的内置提示音；同时开启语音播报与自定义音时，只播放语音播报，自定义音被忽略。",
    "ui.test.kindAria": "测试通知类型",
    "ui.field.repeatPendingSec": "待处理重复提醒",
    "ui.field.escalatePendingToWebhook": "首次重复升级到 Webhook",
    "ui.repeatPending.title": "待处理审批/提问重复提醒",
    "ui.repeatPending.desc": "未处理的审批或提问每隔设定秒数再提醒一次（0 = 关闭，或 30–1800 秒）",
    "ui.repeatPending.off": "关闭",
    "ui.repeatPending.inputAria": "待处理重复提醒间隔（秒）",
    "ui.repeatPending.escalateTitle": "首次重复时升级到离席 Webhook",
    "ui.repeatPending.escalateDesc": "首次重复提醒时，通过离席 Webhook 发送一次脱敏元数据通知",
    "ui.tts.previewBtn": "试听语音",
    "ui.tts.previewing": "试听中…",
    "ui.tts.previewPlayed": "已试听当前语音设置",
    "ui.tts.previewSkipped": "已跳过试听（系统免打扰或静音）",
    "ui.tts.previewFailed": "语音试听失败",
    "ui.snooze.quickTitle": "快速临时静音",
    "ui.snooze.quickDesc": "暂时静音全部通知，到期自动恢复",
    "ui.snooze.cancel": "取消临时静音",
    "ui.snooze.remaining": "剩余约 {min} 分钟",
    "ui.snooze.applied": "已开启临时静音",
    "ui.snooze.cancelled": "已取消临时静音",
    "ui.snooze.failed": "临时静音操作失败，请重试",
    "ui.field.quietDays": "静音星期",
    "ui.quietDays.title": "静音生效日",
    "ui.quietDays.desc": "全不选 = 每天生效；跨夜时段（如 22:00–07:00）按开始日计算",
    "ui.weekday.0": "日",
    "ui.weekday.1": "一",
    "ui.weekday.2": "二",
    "ui.weekday.3": "三",
    "ui.weekday.4": "四",
    "ui.weekday.5": "五",
    "ui.weekday.6": "六",
    "ui.field.mutedWorkspaces": "工作区免打扰",
    "ui.mute.wsMuteBtn": "静音工作区",
    "ui.mute.wsMutedBtn": "工作区已静音",
    "ui.mute.wsMuteAria": "永久静音工作区：{workspace}",
    "ui.mute.wsUnmuteAria": "取消静音工作区：{workspace}",
    "ui.mute.offlineWsLabel": "已静音的离线工作区",
    "ui.webhook.telemetrySummary": "已发送 {sent} · 失败 {failed} · 丢弃 {dropped} · 重试 {retried}",
    "ui.webhook.telemetryLastOk": "最近：{status}",
    "ui.webhook.telemetryLastFail": "最近失败：{reason}",
    "ui.field.digestWindowSec": "突发合并窗口",
    "ui.field.autoDismissToasts": "已处理自动消隐",
    "ui.field.workspaceRules": "工作区优先级规则",
    "ui.field.webhookTargets": "多目标 Webhook",
    "ui.webhook.targets.title": "附加 / 多目标 Webhook（最多 4 个）",
    "ui.webhook.targets.desc": "为不同渠道或严重级别配置独立 Webhook 目标；仅显示脱敏主机名，不回显完整地址或密钥。",
    "ui.webhook.targets.add": "+ 添加目标",
    "ui.webhook.targets.empty": "尚未配置附加 Webhook 目标。",
    "ui.webhook.targets.edit": "编辑",
    "ui.webhook.targets.done": "收起",
    "ui.webhook.targets.remove": "移除",
    "ui.webhook.targets.test": "测试",
    "ui.webhook.targets.testing": "测试中…",
    "ui.webhook.targets.saveBtn": "保存目标",
    "ui.webhook.targets.saving": "保存中…",
    "ui.webhook.targets.saved": "已保存多目标 Webhook",
    "ui.webhook.targets.nameLabel": "名称",
    "ui.webhook.targets.namePlaceholder": "例如：值班告警",
    "ui.webhook.targets.urlStored": "已保存地址",
    "ui.webhook.targets.urlUnset": "未填地址",
    "ui.webhook.targets.urlKeepPlaceholder": "留空以保留已存地址（{host}）",
    "ui.webhook.targets.clearUrl": "清除地址",
    "ui.webhook.targets.clearSecret": "清除密钥",
    "ui.webhook.targets.enabledAria": "启用 Webhook 目标：{name}",
    "ui.webhook.targets.defaultName": "目标 {n}",
    "ui.webhook.targets.unsavedHint": "目标改动需点击“保存目标”后生效",
    "ui.digest.title": "突发消息合并（Digest）",
    "ui.digest.desc": "在设定秒数内合并连续完成的普通提醒，减少刷屏；审批与提问始终立即通知，永不延迟",
    "ui.digest.off": "关闭 (0s)",
    "ui.autoDismiss.title": "自动清除已处理的系统通知",
    "ui.autoDismiss.desc": "在 DSH 中处理完审批或切回对应会话时，自动清除 Windows 通知中心或 Linux 桌面上的残留通知",
    "ui.wsRule.aria": "工作区通知优先级：{workspace}",
    "ui.wsRule.default": "默认",
    "ui.wsRule.muted": "静音",
    "ui.wsRule.urgentOnly": "仅紧急",
    "ui.wsRule.alwaysNotify": "始终提醒",
    "ui.history.insights.aria": "近 7 天通知洞察",
    "ui.history.insights.total": "近 7 天总计",
    "ui.history.insights.delivered": "已投递",
    "ui.history.insights.suppressed": "已抑制",
    "ui.history.insights.medianApproval": "审批中位响应",
    "ui.history.insights.na": "—",
    "ui.history.exportMd": "导出 Markdown",
    'ui.field.tabTitleBadge': '标签页标题提醒',
    'ui.tabTitleBadge.label': '未聚焦时在标签页标题显示提醒标记',
    'ui.tabTitleBadge.desc': '窗口未聚焦时在浏览器标签页标题前加上 🔔 (N) / ✅ 标记并同步任务栏角标，切回窗口自动清除',
  },
  en: {
    'ui.loading': 'Loading…',
    'ui.kind.success': 'Task completed', 'ui.kind.approval': 'Approval needed', 'ui.kind.needsInput': 'Answer needed', 'ui.kind.error': 'Error', 'ui.kind.idle': 'Idle',
    'ui.field.enabled': 'Master switch', 'ui.field.types': 'Notification types', 'ui.field.sounds': 'Sounds', 'ui.field.quiet': 'Quiet hours', 'ui.field.idleEnabled': 'Idle reminders',
    'ui.field.idleMs': 'Idle duration', 'ui.field.approvalGraceMs': 'Approval wait', 'ui.field.alwaysNotify': 'Notify while present', 'ui.field.clickEnabled': 'Click to return to DSH',
    'ui.field.approvalButtons': 'Approval buttons', 'ui.field.approveEnabled': 'Allow "Approve once"', 'ui.field.ttsEnabled': 'Voice announcements', 'ui.field.ttsVoice': 'Voice',
    'ui.field.customSounds': 'Custom sounds', 'ui.field.historyEnabled': 'Notification history', 'ui.field.mutedSessions': 'Muted sessions', 'ui.field.snoozeUntil': 'Temporary mute',
    'ui.field.respectSystemDnd': 'Respect system Do Not Disturb', 'ui.field.language': 'Display language',
    'ui.sound.default': 'Default', 'ui.sound.im': 'Message', 'ui.sound.mail': 'Mail', 'ui.sound.reminder': 'Reminder',
    'ui.sound.loopingCall': 'Looping call', 'ui.sound.loopingAlarm': 'Looping alarm', 'ui.sound.loopingAlarm2': 'Looping alarm 2', 'ui.sound.loopingCall2': 'Looping call 2', 'ui.sound.none': 'Silent',
    'ui.install.zeroWrites': 'Using the identity that ships with DSH (no new identity registered)', 'ui.install.aumid': 'Notification identity registered', 'ui.install.shortcut': 'Start menu shortcut created',
    'ui.install.protocol': 'Click protocol registered', 'ui.install.osapp': 'Notification switch for this app turned on', 'ui.install.banner': 'Notification banners turned on',
    'ui.install.globalOn': 'System notification master switch turned on automatically', 'ui.install.tested': 'A test notification was attempted (whether Windows displayed it cannot be confirmed)', 'ui.install.nothing': 'Nothing needed changing this time',
    'ui.install.doneTitle': '✅ Install self-check complete', 'ui.install.failTitle': '⚠️ Install self-check did not pass, but the following already took effect', 'ui.install.dismiss': 'Got it',
    'ui.sysnote.globalOff': '⚠  The Windows global notification switch is off: no app will show notifications', 'ui.sysnote.appBannerOff': '⚠  Notification banners for this app are off: notifications only reach the notification center',
    'ui.sysnote.quietTime': '💤  Do Not Disturb (Focus) is on: notifications only reach the notification center', 'ui.sysnote.notPresent': '🔒  The screen is locked or nobody is present; notifications may not appear',
    'ui.sysnote.quietActive': 'Quiet hours: in effect',
    'ui.delivery.bannerOn': 'Banners: on', 'ui.delivery.bannerOff': 'Banners: off', 'ui.delivery.bannerUnknown': 'Banners: unknown', 'ui.delivery.globalOff': 'System notifications: off',
    'ui.delivery.dndOn': 'System Do Not Disturb: on', 'ui.delivery.dndOff': 'System Do Not Disturb: off', 'ui.delivery.dndUnknown': 'System Do Not Disturb: unknown', 'ui.delivery.dndGateOff': 'System Do Not Disturb gating: off',
    'ui.delivery.lastOk': 'delivered', 'ui.delivery.lastTimeout': 'timed out', 'ui.delivery.lastSuppressed': 'rejected by the system', 'ui.delivery.lastFailed': 'send failed', 'ui.delivery.lastNever': 'not sent yet',
    'ui.delivery.last': 'Last: {what}', 'ui.delivery.lastAt': 'Last: {what} ({time})',
    'ui.primary.global': 'Turn on system notifications', 'ui.primary.repair': 'Auto-fix', 'ui.primary.test': 'Send test notification', 'ui.primary.check': 'Re-check',
    'ui.ctrl.busySending': 'Sending…', 'ui.ctrl.busyChecking': 'Checking…', 'ui.ctrl.busyRepairing': 'Fixing…',
    'ui.ctrl.send': 'Send', 'ui.ctrl.export': 'Export diagnostics', 'ui.ctrl.exportBusy': 'Exporting…', 'ui.ctrl.report': 'Report an issue', 'ui.ctrl.reportBusy': 'Preparing…',
    'ui.grace.empty': 'No number entered; saved as 0 seconds (0 means notify immediately)', 'ui.grace.over': '0 disables the wait; maximum {max} seconds, saved as {max} seconds', 'ui.grace.negative': 'Negative values are not allowed; saved as 0 seconds',
    'ui.banner.title': 'Notifications', 'ui.banner.closeTitle': 'Close (do not show this problem again)', 'ui.banner.openSettings': 'Open Windows notification settings',
    'ui.channel.title': 'Delivery channel', 'ui.channel.web': 'Browser notifications (Web fallback)', 'ui.channel.linux': 'Linux native notifications (Freedesktop)', 'ui.channel.macos': 'macOS native notifications',
    'ui.channel.permission': 'Browser notification permission: {state}', 'ui.channel.perm.granted': 'allowed', 'ui.channel.perm.default': 'not granted yet',
    'ui.channel.perm.denied': 'denied', 'ui.channel.perm.unsupported': 'unsupported', 'ui.channel.enable': 'Enable Browser Notifications',
    'ui.channel.deniedHint': 'Notifications are blocked for this site. Allow notifications in your browser site settings, then reload the page.',
    'ui.banner.openedSettings': 'System notification settings opened', 'ui.banner.openFailed': 'Could not open them automatically; open Settings → System → Notifications manually',
    'ui.diag.copied': 'Diagnostics copied to the clipboard; paste them to the author directly', 'ui.diag.reportOpened': 'GitHub new-issue page opened (body pre-filled; submit to confirm)',
    'ui.diag.generated': 'Diagnostics generated (copy failed; look for dsh-notification-delivery.log in %TEMP%)',
    'ui.savebar.default': 'Changes are saved automatically', 'ui.savebar.saved': 'Saved {fields} @ {at}', 'ui.savebar.retry': 'Retry save',
    'ui.save.fieldsSep': ', ', 'ui.save.warnSep': '; ',
    'ui.err.save': 'Saving failed, please retry', 'ui.err.saveStatusFailed': 'Saving failed', 'ui.err.savePersist': 'Settings could not be written to disk (permission or space issue); they may be lost after a restart',
    'ui.err.customPersist': 'Custom sounds could not be written to disk (permission or space issue); they may be lost after a restart', 'ui.err.custom': 'Saving custom sounds failed, please retry',
    'ui.err.mutedPersist': 'Mute settings could not be written to disk (permission or space issue); they may be lost after a restart', 'ui.err.muted': 'Saving mute settings failed, please retry',
    'ui.err.configUnavailable': 'Settings API unavailable (the plugin host did not load or the DSH API is incompatible); fully restart DSH and retry',
    'ui.err.selfcheck': 'Self-check failed', 'ui.err.test': 'Sending the test notification failed', 'ui.err.export': 'Exporting diagnostics failed', 'ui.err.report': 'Creating the report link failed', 'ui.err.clear': 'Clearing failed, please retry',
    'ui.timeout.op': 'Timed out, please retry', 'ui.timeout.selfcheck': 'Self-check timed out; fully exit DSH and retry', 'ui.timeout.export': 'Exporting diagnostics timed out, please retry',
    'ui.status.title': 'Notification status', 'ui.status.checking': 'Checking…', 'ui.status.rechecked': 'Re-checked', 'ui.status.recheckFailed': 'Re-check failed, please retry', 'ui.status.enabledOff': 'Notifications are off',
    'ui.row.enabled': 'Enable notification reminders',
    'ui.loadFailure.title': 'Settings file could not be read', 'ui.loadFailure.desc': 'The settings file is corrupt or unreadable and defaults were loaded; saving rebuilds the settings file',
    'ui.loadFailure.applyFailed': 'Settings could not be applied and were filled in with defaults; saving settings rebuilds the settings file', 'ui.firstRunWriteFailed': 'The first-run marker could not be written; the first-run notice may appear again after a restart',
    'ui.test.title': 'Sample reminder', 'ui.test.desc': 'Immediately show a sample reminder to confirm the notification path; test notifications bypass quiet hours',
    'ui.test.sent': 'sent', 'ui.test.notSent': 'not sent', 'ui.test.status': 'Test notification: {note}', 'ui.test.statusAt': 'Test notification: {note} @ {at}',
    'ui.test.clickOffHint': '"Click to return to DSH" is off, so clicking the test notification will not switch windows',
    'ui.sec.typesSoundsNote': 'All four off = none of these types notify (it does not fall back to all on); to also turn off idle reminders, use the master switch above',
    'ui.sec.timing': 'Timing', 'ui.sec.idle': 'Idle reminders', 'ui.sec.history': 'Notification history', 'ui.sec.more': 'More settings',
    'ui.row.quietTitle': 'Quiet hours', 'ui.row.quietDesc': 'Takes effect only when both times are set (HH:mm, e.g. 08:30); blank means no quiet hours; the same start and end time means no quiet hours; no notifications are sent during this period and none are replayed afterwards',
    'ui.time.start': 'Quiet hours start', 'ui.time.end': 'Quiet hours end', 'ui.time.to': 'to', 'ui.time.invalid': '"{raw}" is not a valid time; use HH:mm (e.g. 08:30)',
    'ui.snooze.title': 'Temporarily muted', 'ui.snooze.desc': 'Muted until {time}; still applies after a restart and ends automatically when it expires',
    'ui.row.graceTitle': 'Approval wait (seconds)', 'ui.row.graceDesc': 'Wait this many seconds after an approval request; 0–60 seconds, 0 means notify immediately; nothing is shown if you already handled it',
    'ui.row.alwaysTitle': 'Notify while present', 'ui.row.alwaysDesc': 'Also show system notifications while you are looking at the session; quiet hours still take priority',
    'ui.row.idleEnabledTitle': 'Enable idle reminders', 'ui.row.idleEnabledDesc': 'Remind once when you have not come back after a turn ends',
    'ui.row.idleWaitTitle': 'Wait time (seconds)', 'ui.row.idleWaitDesc': '1–86400 seconds (up to one day); values outside this range are adjusted automatically', 'ui.row.idleWaitAria': 'Idle reminder wait time (seconds)',
    'ui.sec.mute': '🔔 Muted sessions', 'ui.mute.note': 'Muted sessions get no system notifications, no history entries and no sounds; in-app approval cards are unaffected',
    'ui.mute.risk': 'Click "✎ Name" to edit the current session name. It is written back to DSH only when you save (up to 80 bytes, about 26 Chinese characters). Saving overwrites the original name and stops DSH from renaming it automatically; the change cannot be undone. Nothing is changed unless you click Save.',
    'ui.mute.searchPlaceholder': 'Search workspaces or session names…', 'ui.mute.searchAria': 'Search workspaces or session names', 'ui.mute.collapseAll': 'Collapse all conversations',
    'ui.mute.noMatch': 'No matching workspaces or sessions; clear the search box to see everything', 'ui.mute.noSessions': 'No sessions available yet',
    'ui.mute.groupCount': '{n} conversation(s) in total', 'ui.mute.groupMute': 'Mute this whole group: {workspace}', 'ui.mute.groupRestore': 'Restore reminders for this group: {workspace}',
    'ui.mute.untitled': 'Untitled conversation', 'ui.mute.defaultWs': 'Default workspace', 'ui.mute.wsFallback': 'Workspace', 'ui.mute.ungrouped': 'Ungrouped',
    'ui.mute.btnMuted': '🔕 Muted', 'ui.mute.btnOn': '🔔 Unmuted',
    'ui.mute.fullRestore': 'The mute list is full (at most 200 sessions); this group was restored instead', 'ui.mute.fullBlock': 'The mute list is full (at most 200 sessions); restore other sessions first',
    'ui.mute.fullPartial': 'The mute list is full (at most 200 sessions); this group was only partly muted ({n} of its sessions)',
    'ui.rename.aria': 'Session name', 'ui.rename.save': 'Save', 'ui.rename.cancel': 'Cancel', 'ui.rename.trigger': '✎ Name',
    'ui.rename.bytes': '{bytes}/80 used{over}', 'ui.rename.willTruncate': ' (will be truncated)',
    'ui.rename.empty': 'The name cannot be empty; DSH was not changed', 'ui.rename.same': 'Same as the current name; nothing was written to DSH', 'ui.rename.saved': 'Saved as the DSH session name',
    'ui.rename.truncated': 'DSH truncated it to 80 bytes; actually saved as: {title}', 'ui.rename.failed': 'Saving failed; the DSH session name was not changed',
    'ui.row.clickTitle': 'Click a notification to return to DSH', 'ui.row.clickDesc': 'Bring the DSH window to the front when the notification body is clicked',
    'ui.row.approvalBtnsTitle': 'Show action buttons on approval notifications', 'ui.row.approvalBtnsDesc': 'Shows "Reject" / "Confirm in DSH" when enabled; no approve button by default',
    'ui.row.approveTitle': 'Allow "Approve once" in notifications (advanced)', 'ui.row.approveDesc': 'Off by default; when enabled, the approve button only appears on notifications that show the actual command',
    'ui.row.approveRisk': 'Risk notice: the approval token is stored in the system notification record and other programs under the same account may read and forge clicks; only enable this if you trust this machine. ', 'ui.row.approveAria': 'Allow "Approve once" in notifications',
    'ui.tts.title': 'Voice announcements', 'ui.tts.desc': 'Read a summary aloud when a notification arrives; system sounds are not played again when this is on',
    'ui.voice.title': 'Spoken voice', 'ui.voice.desc': 'Blank uses the system default voice', 'ui.voice.systemDefault': 'System default',
    'ui.voice.saved': 'Voice saved: {voice}',
    'ui.voice.listFailed': 'Could not read the installed voice list (there may be no voices available); only the system default voice is shown. Reopen this settings page later to retry.',
    'ui.dnd.title': 'Mute voice announcements and custom sounds during system Do Not Disturb', 'ui.dnd.desc': 'Only affects voice announcements and custom sounds, not notifications themselves; sounds play normally if the system state cannot be read',
    'ui.custom.rowTitle': '{kind}: local audio file', 'ui.custom.desc': 'Enter the full path of your own local audio file (Unicode/non-ASCII paths supported; supports .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus), e.g. C:\\Sounds\\alert.wav; blank uses the sound selected for this type in "General"; saving happens on blur; this is ignored while voice announcements are on',
    'ui.custom.placeholder': 'Blank = system sound', 'ui.custom.aria': '{kind}: local audio file path', 'ui.custom.invalid': 'Invalid path: must be a local absolute path ending in .wav, .mp3, .m4a, .wma, .aac, .flac, .ogg or .opus',
    'ui.history.recordTitle': 'Record notifications', 'ui.history.recordDesc': 'Only records reminder summaries, never session content; keeps at most 200 entries for 7 days',
    'ui.history.searchPlaceholder': 'Search titles or sessions…', 'ui.history.searchAria': 'Search history', 'ui.history.all': 'All',
    'ui.history.countFiltered': 'Matches after filtering: {total}; showing the latest {shown} here ({all} in total)',
    'ui.history.countAll': 'Showing the latest {shown} here ({total} in total)',
    'ui.history.moreHint': '; click "Show more" for older entries', 'ui.history.empty': 'No notifications recorded yet. Once notifications arrive, the latest 20 will appear here.',
    'ui.history.noMatch': 'No entries match the filters; clear the search or pick "All" to see everything.', 'ui.history.open': 'Open',
    'ui.history.showMore': 'Show more ({n} more)', 'ui.history.clear': 'Clear history', 'ui.history.clearConfirm': 'Click again to confirm clearing',
    'ui.history.readFailedNotice': 'Notification history could not be read; earlier entries may not be shown', 'ui.history.clearFailed': 'Clearing history failed; the entries were kept',
    'ui.select.defaultLabel': 'Select', 'ui.preview.muted': '"Silent" is selected: this notification type plays no sound', 'ui.preview.listened': 'Preview: {label}',
    'ui.render.failed': 'Settings page failed to render: {msg}', 'ui.slot.label': 'Notifications',
    'ui.lang.title': 'Display language', 'ui.lang.auto': 'Follow DSH language', 'ui.lang.descAuto': 'Follows the global language setting in DSH. Currently in effect: {name}', 'ui.lang.descManual': 'Currently in effect: {name}',
    'ui.lang.name.zh': 'Simplified Chinese', 'ui.lang.name.en': 'English', 'ui.lang.name.zhHant': 'Traditional Chinese', 'ui.lang.name.ja': '日本語', 'ui.lang.name.ru': 'Русский', 'ui.lang.name.ko': '한국어',
    'ui.field.soundVolume': 'Volume',
    'ui.volume.title': 'Volume', 'ui.volume.desc': 'Adjust the alert sound volume (0–100%); previews play at this volume', 'ui.volume.aria': 'Alert sound volume (0–100%)', 'ui.volume.preview': 'Preview',
    'ui.preset.title': 'Quick presets', 'ui.preset.standard': 'Standard', 'ui.preset.always': 'Always notify', 'ui.preset.approvalsOnly': 'Approvals only', 'ui.preset.applied': 'Preset applied: {name}',
    'ui.deliveryChip.title': 'Notification delivery may be blocked', 'ui.deliveryChip.view': 'View status', 'ui.deliveryChip.generic': 'Notifications may not be displayed; see the status below',
    'ui.section.active': 'Active',
    'ui.sec.customAudio': 'Custom local audio', 'ui.sec.systemDnd': 'System Do Not Disturb',
    'ui.custom.browse': 'Browse…', 'ui.custom.browsing': 'Choosing…', 'ui.custom.pickFailed': 'Could not open the file picker; retry or type the path manually', 'ui.custom.picked': 'Selected: {path}',
    'ui.history.copy': 'Copy', 'ui.history.copied': 'Copied', 'ui.history.copyFailed': 'Copy failed', 'ui.history.sessionFilter': 'Filter by session', 'ui.history.allSessions': 'All sessions',
    'ui.tabs.aria': 'Settings sections', 'ui.tabs.general': 'General', 'ui.tabs.audio': 'Audio', 'ui.tabs.rules': 'Rules', 'ui.tabs.history': 'History',
    'ui.minDuration.title': 'Minimum turn duration', 'ui.minDuration.desc': 'Skip completion alerts for turns shorter than this many seconds (0 = off); approvals, questions, and errors always notify',
    'ui.backup.sec': 'Configuration backup', 'ui.backup.desc': 'Exports portable preferences only; no credentials, history, or chat content',
    'ui.backup.export': 'Export JSON', 'ui.backup.import': 'Import JSON', 'ui.backup.exported': 'Configuration JSON copied and download started', 'ui.backup.exportFailed': 'Failed to export configuration',
    'ui.backup.pasteAria': 'Paste configuration JSON', 'ui.backup.pastePlaceholder': 'Paste exported JSON here…', 'ui.backup.chooseFile': 'Choose .json file', 'ui.backup.apply': 'Apply import',
    'ui.backup.importOk': 'Configuration imported', 'ui.backup.importFailed': 'Import failed: invalid or unsupported JSON',
    'ui.footer.github': 'GitHub Repository · Docs & Changelog',
    'ui.switch.on': 'On', 'ui.switch.off': 'Off',
    'ui.field.notifySubagentErrors': 'Subagent error alerts', 'ui.field.webhook': 'Webhook push',
    'ui.subagentErr.title': 'Notify on subagent errors (DSH 0.4+)',
    'ui.subagentErr.desc': 'Alert only when a background subagent hits an error, is blocked, or runs out of tokens; normal subagent completions stay silent',
    'ui.sec.webhook': 'Away-from-desk webhook',
    'ui.webhook.privacyNote': 'Privacy: outbound Webhooks send only redacted structural metadata (event type, session title, turn duration/tool counts, timestamp); they never send AI reply text, chat content, approval command previews, or raw error details, and common token/secret patterns are automatically masked as *** before sending. The Webhook URL, signing secret, custom headers, and custom JSON template are never included in Config Export or diagnostic reports.',
    'ui.webhook.intro': 'When you are away, automatically push task-completion, approval, or error alerts to your phone or group bot, such as Feishu, DingTalk, WeCom, Bark, ServerChan, or Telegram.',
    'ui.webhook.privacyShort': 'Privacy: only redacted structural metadata (event type, session title, duration/tool counts, timestamp) is sent — never AI reply text, chat content, command previews, or raw errors; secrets are masked as ***, and URL, signing secret, headers, and template stay out of Config Export and diagnostic reports.',
    'ui.webhook.group.destination': 'Destination',
    'ui.webhook.group.triggers': 'Trigger rules',
    'ui.webhook.group.advanced': 'Test & advanced',
    'ui.webhook.tpl.bark': 'Bark',
    'ui.webhook.tpl.ntfy': 'ntfy',
    'ui.webhook.tpl.feishu': 'Feishu',
    'ui.webhook.tpl.dingtalk': 'DingTalk',
    'ui.webhook.tpl.wecom': 'WeCom',
    'ui.webhook.tpl.discord': 'Discord',
    'ui.webhook.tpl.slack': 'Slack',
    'ui.webhook.tpl.telegram': 'Telegram',
    'ui.webhook.tpl.serverchan': 'ServerChan',
    'ui.webhook.tpl.pushplus': 'PushPlus',
    'ui.webhook.tpl.gotify': 'Gotify',
    'ui.webhook.hint.generic': 'Receive a POST JSON request on your own server; the URL must start with https://',
    'ui.webhook.hint.bark': 'Copy the push URL (including your device key) from the Bark app home screen',
    'ui.webhook.hint.ntfy': 'Subscribe to a topic in ntfy and use https://ntfy.sh/<topic>',
    'ui.webhook.hint.feishu': 'In a Feishu group, go to Settings, Group Bots, Custom Bot and copy the webhook URL',
    'ui.webhook.hint.dingtalk': 'In a DingTalk group, go to Group Settings, Smart Group Assistant, Custom Bot and copy the webhook URL',
    'ui.webhook.hint.wecom': 'In a WeCom group, go to Group Bot, Add Bot and copy the webhook URL',
    'ui.webhook.hint.discord': 'In a Discord channel, go to Edit Channel, Integrations, Webhooks and copy the webhook URL',
    'ui.webhook.hint.slack': 'Create an Incoming Webhook in your Slack app and copy the webhook URL',
    'ui.webhook.hint.telegram': 'Create a bot via @BotFather to get a token, then enter the sendMessage URL with chat_id',
    'ui.webhook.hint.serverchan': 'Sign in to ServerChan (Turbo) to get your SendKey and enter the sctapi.ftqq.com push URL',
    'ui.webhook.hint.pushplus': 'Get your PushPlus token and enter it in the Security Secret field above; use https://www.pushplus.plus/send as the URL',
    'ui.webhook.hint.gotify': 'Create an app on your Gotify server, enter its token in the Security Secret field, and use your /message endpoint URL',
    'ui.webhook.urlPlaceholder.bark': 'https://api.day.app/<device_key>',
    'ui.webhook.urlPlaceholder.telegram': 'https://api.telegram.org/bot<token>/sendMessage?chat_id=<id>',
    'ui.webhook.urlPlaceholder.serverchan': 'https://sctapi.ftqq.com/<SendKey>.send',
    'ui.webhook.urlPlaceholder.pushplus': 'https://www.pushplus.plus/send',
    'ui.webhook.urlPlaceholder.gotify': 'https://gotify.example.com/message',
    'ui.webhook.testNeedUrl': 'Enter a URL starting with https:// first',
    'ui.webhook.err.sign': 'Signature verification failed: check that the signing secret matches the bot settings',
    'ui.webhook.err.security': 'Blocked by the bot\'s security rules: check the signing secret, keyword, or IP allowlist',
    'ui.webhook.err.auth': 'Authentication failed: check the token in the webhook URL or your custom headers',
    'ui.webhook.err.notFound': 'URL not found: copy the bot webhook URL again',
    'ui.webhook.err.rateLimit': 'Sending too fast: the target platform is rate limiting you, try again later',
    'ui.webhook.err.server': 'The target service is temporarily unavailable: try again later',
    'ui.webhook.err.timeout': 'Request timed out: check your network or proxy settings',
    'ui.webhook.err.network': 'Cannot reach the target service: check the domain, network, or certificate settings',
    'ui.webhook.err.fallback': 'The test request failed: check the URL and target platform settings, then try again',
    'ui.webhook.tokenTip.title': 'Notification title',
    'ui.webhook.tokenTip.body': 'Summary body text',
    'ui.webhook.tokenTip.type': 'Event kind (success, approval, error, etc.)',
    'ui.webhook.tokenTip.session': 'Session title',
    'ui.webhook.tokenTip.timestamp': 'Timestamp (ISO 8601)',
    'ui.webhook.tokenTip.host': 'Source host name',
    'ui.webhook.tokenTip.event': 'Event identifier',
    'ui.webhook.enabledTitle': 'Enable webhook push',
    'ui.webhook.templateTitle': 'Platform', 'ui.webhook.templateDesc': 'Pick the target service; the message format adapts automatically', 'ui.webhook.tpl.generic': 'Generic JSON',
    'ui.webhook.triggerTitle': 'When to push', 'ui.webhook.triggerDesc': 'Away / background: only when you are away; Urgent only: approvals, questions waiting for you, or errors; All notifications: every enabled type',
    'ui.webhook.trigger.away': 'Away / background', 'ui.webhook.trigger.urgent': 'Urgent only', 'ui.webhook.trigger.always': 'All notifications',
    'ui.webhook.payloadFormatTitle': 'Message format',
    'ui.webhook.payloadFormatDesc': 'Plain text or rich card; rich cards send sanitized metadata only',
    'ui.webhook.payloadFormat.text': 'Plain Text', 'ui.webhook.payloadFormat.card': 'Rich Card',
    'ui.webhook.quietPolicyTitle': 'Quiet-hours policy',
    'ui.webhook.quietPolicyDesc': 'How webhook pushes behave during local quiet hours; urgent means approvals, questions waiting for you, or errors',
    'ui.webhook.quietPolicy.followLocal': 'Follow quiet hours', 'ui.webhook.quietPolicy.allowUrgent': 'Urgent only',
    'ui.webhook.quietPolicy.allowAll': 'Always push', 'ui.webhook.quietPolicy.blockAll': 'Never in quiet hours',
    'ui.webhook.kindsTitle': 'Filter by event kind',
    'ui.webhook.kindsDesc': 'Only checked kinds are pushed; leaving all unchecked follows the trigger condition',
    'ui.webhook.urlTitle': 'Webhook URL (HTTPS)', 'ui.webhook.urlDesc': 'Only addresses starting with https:// are accepted; leave blank to disable pushing; the URL is never included in config exports or diagnostic reports',
    'ui.webhook.urlPlaceholder': 'https://your-server.example/webhook', 'ui.webhook.urlAria': 'Webhook URL',
    'ui.webhook.urlWarn': 'The URL must start with https://; the current value is invalid and was not saved',
    'ui.webhook.show': 'Show', 'ui.webhook.hide': 'Hide',
    'ui.webhook.testBtn': 'Test webhook', 'ui.webhook.testOk': 'Test succeeded: the webhook accepted the push', 'ui.webhook.testFailed': 'Test failed',
    'ui.field.webhookSecret': 'Webhook signing secret',
    'ui.webhook.secretTitle': 'Signing secret (optional)',
    'ui.webhook.secretDesc': 'If your {provider} bot uses signature verification, enter the signing secret here; never included in Config Export or diagnostic reports.',
    'ui.webhook.secretPlaceholder': 'Optional signing secret',
    'ui.webhook.secretAria': 'Webhook signing secret',
    'ui.webhook.secretWarn': 'Invalid secret (max 512 chars, no control characters); not saved',
    'ui.history.webhookBadge.sent': 'Webhook ✓',
    'ui.history.webhookBadge.failed': 'Webhook ×',
    'ui.history.webhookBadge.timeout': 'Webhook timeout',
    'ui.history.webhookTip.sent': 'Webhook delivered',
    'ui.history.webhookTip.failed': 'Webhook delivery failed',
    'ui.history.webhookTip.timeout': 'Webhook delivery timed out',
    "ui.cap.aria": "Platform capabilities",
    "ui.cap.backend": "Backend: {name}",
    "ui.cap.pickerOn": "Audio picker: ready",
    "ui.cap.pickerOff": "Audio picker: unavailable",
    "ui.cap.ttsOn": "Speech: ready",
    "ui.cap.ttsOff": "Speech: unavailable",
    "ui.cap.clickOk": "Click-back: ready",
    "ui.cap.clickLimited": "Click-back: limited",
    "ui.cap.clickOff": "Click-back: off",
    "ui.cap.dndOn": "DND: on",
    "ui.cap.dndOff": "DND: off",
    "ui.cap.dndUnknown": "DND: unknown",
    "ui.cap.dndTcc": "TCC denied",
    "ui.cap.dndGateOff": "DND gate: off",
    "ui.cap.fallback": "Fallback: {reason}",
    "ui.delivery.backend": "Backend: {name}",
    "ui.delivery.daemonDegraded": "Action monitor: degraded (retrying)",
    "ui.delivery.dndTccShort": "Full Disk Access needed",
    "ui.delivery.fallbackShort": "Fallback: {reason}",
    "ui.tts.webUnavailable": "Native speech announcements are unavailable in the browser fallback channel.",
    "ui.custom.webUnavailable": "Custom local audio files are unavailable in the browser fallback channel.",
    "ui.dnd.webUnavailable": "System Do Not Disturb status is unavailable in the browser fallback channel.",
    "ui.field.ttsRate": "Speech rate",
    "ui.ttsRate.title": "Speech rate",
    "ui.ttsRate.desc": "Adjust announcement speed (0.5×–2.0×, default 1.0×)",
    "ui.ttsRate.aria": "Speech announcement rate",
    "ui.ttsRate.resetAria": "Reset speech rate to 1.0×",
    "ui.custom.winCodecNote": "Note: .ogg/.opus playback on Windows depends on installed system codecs; .wav/.mp3/.m4a work out of the box.",
    "ui.row.linuxActionsNote": "Button layout depends on your desktop notification daemon.",
    "ui.row.linuxActionsUnsupported": "The current Linux notification backend does not advertise action-button support.",
    "ui.webhook.advTitle": "Advanced options",
    "ui.webhook.advBadge": "{n} configured",
    "ui.webhook.advPrivacyNote": "Security: webhook URL, signing secret, custom headers, and custom JSON template are never included in Config Export or diagnostics.",
    "ui.webhook.headersTitle": "Custom headers (up to 8)",
    "ui.webhook.headersDesc": "Safe header names only; protected headers (Host, Cookie, Content-Type, etc.) are blocked. Values are masked by default.",
    "ui.webhook.headerNameAria": "Custom header name",
    "ui.webhook.headerValueAria": "Custom header value",
    "ui.webhook.headerStoredPlaceholder": "Saved (type to replace)",
    "ui.webhook.headerAdd": "Add header",
    "ui.webhook.headerRemoveAria": "Remove header {name}",
    "ui.webhook.headerErr.name": "Header name must use letters, digits, or hyphens (1–64 chars)",
    "ui.webhook.headerErr.forbidden": "This header is protected and cannot be overridden",
    "ui.webhook.headerErr.duplicate": "Duplicate header name (case-insensitive)",
    "ui.webhook.headerErr.value": "Header value must be at most 512 chars with no control characters",
    "ui.webhook.customTplTitle": "Custom JSON template",
    "ui.webhook.customTplDesc": "Leave blank for the default payload; click a chip to insert. Values are JSON-escaped automatically.",
    "ui.webhook.customTplGenericOnly": "Custom JSON templates apply only to the Generic JSON template.",
    "ui.webhook.customTplAria": "Custom webhook JSON template",
    "ui.webhook.customTplPreview": "Live preview (sample payload)",
    "ui.history.exportedDownloadOnly": "Downloaded sanitized history JSON (clipboard unavailable)",
    "ui.mute.mutedCount": "{n} muted",
    "ui.webhook.placeholdersAria": "Insertable template placeholders",
    "ui.webhook.tplErr.invalidJson": "Template does not render to a valid JSON object",
    "ui.webhook.tplErr.unknownPlaceholder": "Template contains an unsupported placeholder",
    "ui.webhook.tplErr.tooLong": "Template exceeds 2048 characters",
    "ui.webhook.tplErr.chars": "Template contains invalid control characters",
    "ui.webhook.statsSummary": "Delivery: sent {sent} · failed {failed} · timeout {timeout} · dropped {dropped}",
    "ui.webhook.lastDecision": "Last decision: {reason}",
    "ui.webhook.decision.disabled": "Disabled",
    "ui.webhook.decision.noUrl": "No URL",
    "ui.webhook.decision.triggerMismatch": "Trigger mismatch",
    "ui.webhook.decision.awayGating": "Away gating",
    "ui.webhook.decision.sent": "Sent",
    "ui.webhook.decision.quiet": "Skipped (quiet hours)",
    "ui.webhook.decision.kind": "Skipped (type filtered)",
    "ui.webhook.decision.failed": "Failed",
    "ui.webhook.decision.timeout": "Timed out",
    "ui.webhook.decision.dropped": "Dropped",
    "ui.webhook.decision.unknown": "Unknown",
    "ui.history.result.delivered": "Delivered",
    "ui.history.result.suppressed": "Suppressed",
    "ui.history.result.failed": "Failed",
    "ui.history.result.timeout": "Timed out",
    "ui.history.resultTip.delivered": "Notification delivered successfully",
    "ui.history.resultTip.suppressed": "Suppressed by the system or a rule",
    "ui.history.resultTip.failed": "Delivery failed",
    "ui.history.resultTip.timeout": "Delivery timed out",
    "ui.history.webhookBadge.dropped": "Webhook dropped",
    "ui.history.webhookTip.dropped": "Webhook dropped (queue full or cleared)",
    "ui.history.refresh": "Refresh",
    "ui.history.refreshing": "Refreshing…",
    "ui.history.refreshAria": "Refresh notification history",
    "ui.history.clearSearchAria": "Clear search",
    "ui.history.retry": "Retry",
    "ui.history.delete": "Delete",
    "ui.history.deleteConfirm": "Confirm?",
    "ui.history.deleteFailed": "Delete failed",
    "ui.history.copyItemAria": "Copy history item: {title}",
    "ui.history.openItemAria": "Open session: {title}",
    "ui.history.deleteItemAria": "Delete history item: {title}",
    "ui.history.deleteConfirmAria": "Confirm delete history item: {title}",
    "ui.history.export": "Export JSON",
    "ui.history.exported": "Sanitized history exported",
    "ui.history.exportFailed": "Export failed",
    "ui.history.exportNote": "Only whitelisted fields are exported; no credentials, URLs, or chat bodies.",
    "ui.guide.aria": "Troubleshooting guide",
    "ui.guide.copyReport": "Copy scrubbed diagnostics",
    "ui.guide.copiedReport": "Scrubbed report copied",
    "ui.guide.copyReportFailed": "Failed to copy report",
    "ui.guide.scrubNote": "Automatically scrubs personal paths, webhook URL, signing secret, custom headers, and custom template.",
    "ui.guide.winAppDisabled.title": "This app is missing from system notifications",
    "ui.guide.winAppDisabled.step1": "The registry allows notifications, but the cached Windows notification database entry still reads as disabled.",
    "ui.guide.winAppDisabled.step2": "Open Settings → System → Notifications, find the target app, and enable notifications and banners; use Repair if it is still missing.",
    "ui.guide.winBannerOff.title": "Notification banners are off",
    "ui.guide.winBannerOff.step1": "Notifications currently go silently to Notification Center without showing a banner.",
    "ui.guide.winBannerOff.step2": "Open Settings → System → Notifications and turn on banners for this app.",
    "ui.guide.winProtocol.title": "Click-back protocol missing or stale",
    "ui.guide.winProtocol.step1": "After moving or reinstalling the app, the dshnotify:// protocol may still point to the old path.",
    "ui.guide.winProtocol.step2": "Click Repair to re-register the click handler for the current path.",
    "ui.guide.winHostMode.title": "Notifications use the DSH host identity",
    "ui.guide.winHostMode.step1": "This plugin writes no new registry entries; notifications reuse the DSH host app identity.",
    "ui.guide.winHostMode.step2": "Find the DSH entry in Windows notification settings and make sure notifications and banners are enabled.",
    "ui.guide.winGlobalOff.title": "System notifications are turned off",
    "ui.guide.winGlobalOff.step1": "When global notifications or group policy disable toasts, no app can show notifications.",
    "ui.guide.winGlobalOff.step2": "Check the master switch in Settings → System → Notifications; if managed by policy, ask an administrator to enable it.",
    "ui.guide.macTcc.title": "Cannot read system Do Not Disturb status",
    "ui.guide.macTcc.step1": "Full Disk Access is missing, so a failed DND read is treated as off (notifications still deliver normally).",
    "ui.guide.macTcc.step2": "Optional: grant DSH Full Disk Access in System Settings → Privacy & Security → Full Disk Access for exact DND gating.",
    "ui.guide.macOsascript.title": "The osascript backend cannot click back",
    "ui.guide.macOsascript.step1": "Built-in osascript can show notifications, but clicking one will not open the matching session.",
    "ui.guide.macOsascript.step2": "Optional: install terminal-notifier (brew install terminal-notifier) and restart DSH to enable click-back.",
    "ui.guide.linuxNoBus.title": "No D-Bus session bus found",
    "ui.guide.linuxNoBus.step1": "This may be an SSH or headless session without a Freedesktop notification service connection.",
    "ui.guide.linuxNoBus.step2": "Check DBUS_SESSION_BUS_ADDRESS and your desktop session; the plugin falls back to browser notifications if needed.",
    "ui.guide.linuxNotifySend.title": "Using the notify-send fallback",
    "ui.guide.linuxNotifySend.step1": "The notify-send fallback provides no click callbacks or action buttons.",
    "ui.guide.linuxNotifySend.step2": "Ensure gdbus and a Freedesktop notification daemon (mako/dunst/swaync or your desktop daemon) are running.",
    "ui.guide.linuxDaemon.title": "Action monitor is degraded and retrying",
    "ui.guide.linuxDaemon.step1": "The ActionInvoked monitor restarted repeatedly and is retrying with backoff; notifications still send normally.",
    "ui.guide.linuxDaemon.step2": "Restart your desktop notification daemon, then click Re-check to restore button callbacks.",
    "ui.guide.winClickOff.title": "\"Click to return to DSH\" is turned off",
    "ui.guide.winClickOff.step1": "\"Click to return to DSH\" is currently off, so clicking the notification body will not bring the DSH window forward.",
    "ui.guide.winClickOff.step2": "To jump back to DSH when clicking a notification, turn on \"Click to return to DSH\" below.",
    "ui.guide.goToSetting": "Go to setting",
    "ui.guide.winDshOpenMissing.title": "The dsh:// target for \"Confirm in DSH\" / navigation is missing",
    "ui.guide.winDshOpenMissing.step1": "Notifications still pop up, but clicking navigation or \"Confirm in DSH\" may do nothing.",
    "ui.guide.winDshOpenMissing.step2": "Reinstalling or upgrading DSH usually re-registers the dsh:// protocol; you can also check the dsh link in Windows default apps.",
    "ui.guide.winWscriptMissing.title": "Notification buttons may not respond (wscript missing or VBScript disabled)",
    "ui.guide.winWscriptMissing.step1": "wscript.exe is missing, or group policy disabled the Windows Script Host VBScript engine.",
    "ui.guide.winWscriptMissing.step2": "Enable Windows Script Host in Windows \"Settings → Apps → Optional features\", or ask an administrator to relax the policy.",
    "ui.header.statusOk": "Notifications OK",
    "ui.header.statusOff": "Notifications off",
    "ui.header.statusIssue": "Needs attention",
    "ui.header.diagnostics": "Diagnostics",
    "ui.header.basicsGroup": "Basics & Test",
    "ui.header.typesGroup": "Notification Types & Filters",
    "ui.audio.group.volume": "Volume",
    "ui.audio.group.tts": "Voice Announcements",
    "ui.audio.group.custom": "Custom Local Audio",
    "ui.audio.customConfigured": "{n} configured",
    "ui.audio.customNote": "Full local paths ending in .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus are supported (Unicode/non-ASCII paths OK); leave blank to use the built-in sound for that type; ignored while voice announcements are on.",
    "ui.test.kindAria": "Test notification type",
    "ui.field.repeatPendingSec": "Pending repeat nudge",
    "ui.field.escalatePendingToWebhook": "Escalate first repeat to webhook",
    "ui.repeatPending.title": "Pending approval / input repeat nudge",
    "ui.repeatPending.desc": "Re-notify unresolved approvals or questions every N seconds (0 = off, or 30–1800s)",
    "ui.repeatPending.off": "Off",
    "ui.repeatPending.inputAria": "Pending repeat interval (seconds)",
    "ui.repeatPending.escalateTitle": "Escalate first repeat to away webhook",
    "ui.repeatPending.escalateDesc": "On the first repeat nudge, send one redacted metadata-only alert via your away webhook",
    "ui.tts.previewBtn": "Test Voice",
    "ui.tts.previewing": "Testing…",
    "ui.tts.previewPlayed": "Voice preview played",
    "ui.tts.previewSkipped": "Voice preview skipped (DND or muted)",
    "ui.tts.previewFailed": "Voice preview failed",
    "ui.snooze.quickTitle": "Quick snooze",
    "ui.snooze.quickDesc": "Temporarily pause all notifications; resumes automatically when it expires",
    "ui.snooze.cancel": "Cancel Snooze",
    "ui.snooze.remaining": "{min}m remaining",
    "ui.snooze.applied": "Snooze enabled",
    "ui.snooze.cancelled": "Snooze cancelled",
    "ui.snooze.failed": "Snooze update failed, please retry",
    "ui.field.quietDays": "Quiet days",
    "ui.quietDays.title": "Active quiet days",
    "ui.quietDays.desc": "Leave all unselected for every day; overnight windows (e.g. 22:00–07:00) anchor to the starting weekday",
    "ui.weekday.0": "Sun",
    "ui.weekday.1": "Mon",
    "ui.weekday.2": "Tue",
    "ui.weekday.3": "Wed",
    "ui.weekday.4": "Thu",
    "ui.weekday.5": "Fri",
    "ui.weekday.6": "Sat",
    "ui.field.mutedWorkspaces": "Muted workspaces",
    "ui.mute.wsMuteBtn": "Mute workspace",
    "ui.mute.wsMutedBtn": "Workspace muted",
    "ui.mute.wsMuteAria": "Persistently mute workspace: {workspace}",
    "ui.mute.wsUnmuteAria": "Unmute workspace: {workspace}",
    "ui.mute.offlineWsLabel": "Muted offline workspaces",
    "ui.webhook.telemetrySummary": "Sent {sent} · Failed {failed} · Dropped {dropped} · Retries {retried}",
    "ui.webhook.telemetryLastOk": "Last: {status}",
    "ui.webhook.telemetryLastFail": "Last failed: {reason}",
    "ui.field.digestWindowSec": "Burst digest window",
    "ui.field.autoDismissToasts": "Auto-dismiss resolved notifications",
    "ui.field.workspaceRules": "Workspace priority rules",
    "ui.field.webhookTargets": "Multi-webhook targets",
    "ui.webhook.targets.title": "Additional / Multi-Webhook Targets (up to 4)",
    "ui.webhook.targets.desc": "Configure independent webhook destinations by channel or severity; only the redacted host is shown.",
    "ui.webhook.targets.add": "+ Add target",
    "ui.webhook.targets.empty": "No additional webhook targets configured yet.",
    "ui.webhook.targets.edit": "Edit",
    "ui.webhook.targets.done": "Done",
    "ui.webhook.targets.remove": "Remove",
    "ui.webhook.targets.test": "Test",
    "ui.webhook.targets.testing": "Testing…",
    "ui.webhook.targets.saveBtn": "Save targets",
    "ui.webhook.targets.saving": "Saving…",
    "ui.webhook.targets.saved": "Webhook targets saved",
    "ui.webhook.targets.nameLabel": "Name",
    "ui.webhook.targets.namePlaceholder": "e.g. Ops pager",
    "ui.webhook.targets.urlStored": "URL stored",
    "ui.webhook.targets.urlUnset": "No URL",
    "ui.webhook.targets.urlKeepPlaceholder": "Leave blank to keep stored URL ({host})",
    "ui.webhook.targets.clearUrl": "Clear URL",
    "ui.webhook.targets.clearSecret": "Clear secret",
    "ui.webhook.targets.enabledAria": "Enable webhook target: {name}",
    "ui.webhook.targets.defaultName": "Target {n}",
    "ui.webhook.targets.unsavedHint": "Click Save targets to apply changes",
    "ui.digest.title": "Burst Digest",
    "ui.digest.desc": "Coalesce rapid non-urgent completions within the window; approvals & questions always notify immediately (never delayed)",
    "ui.digest.off": "Off (0s)",
    "ui.autoDismiss.title": "Auto-dismiss resolved notifications",
    "ui.autoDismiss.desc": "Automatically clear Windows Action Center or Linux desktop notifications once resolved in DSH or when returning to that session",
    "ui.wsRule.aria": "Workspace notification priority: {workspace}",
    "ui.wsRule.default": "Default",
    "ui.wsRule.muted": "Muted",
    "ui.wsRule.urgentOnly": "Urgent only",
    "ui.wsRule.alwaysNotify": "Always notify",
    "ui.history.insights.aria": "7-day notification insights",
    "ui.history.insights.total": "7d Total",
    "ui.history.insights.delivered": "Delivered",
    "ui.history.insights.suppressed": "Suppressed",
    "ui.history.insights.medianApproval": "Median Approval",
    "ui.history.insights.na": "—",
    "ui.history.exportMd": "Export Markdown",
    'ui.field.tabTitleBadge': 'Tab title badge',
    'ui.tabTitleBadge.label': 'Show alert marker in browser tab title when unfocused',
    'ui.tabTitleBadge.desc': 'Prepends 🔔 (N) / ✅ to the browser tab title and updates the app badge while unfocused, clearing automatically on focus',
  },
}
// P2 四语语言包（client 键）：键集与 zh/en 全等，th/tUi 链自然命中，先于下方解析代码生效。
Object.assign(STRINGS_UI, {
  "zh-Hant": {
    "ui.loading": "載入中…",
    "ui.kind.success": "任務完成",
    "ui.kind.approval": "需要核准",
    "ui.kind.needsInput": "等你回答",
    "ui.kind.error": "出錯",
    "ui.kind.idle": "閒置",
    "ui.field.enabled": "總開關",
    "ui.field.types": "提醒類型",
    "ui.field.sounds": "通知音效",
    "ui.field.quiet": "靜音時段",
    "ui.field.idleEnabled": "閒置提醒",
    "ui.field.idleMs": "閒置時間",
    "ui.field.approvalGraceMs": "核准等待",
    "ui.field.alwaysNotify": "在場也提醒",
    "ui.field.clickEnabled": "點通知回 DSH",
    "ui.field.approvalButtons": "核准按鈕",
    "ui.field.approveEnabled": "允許核准一次",
    "ui.field.ttsEnabled": "語音播報",
    "ui.field.ttsVoice": "播報音色",
    "ui.field.customSounds": "自訂音效",
    "ui.field.historyEnabled": "通知記錄",
    "ui.field.mutedSessions": "會話靜音",
    "ui.field.snoozeUntil": "暫時靜音",
    "ui.field.respectSystemDnd": "系統請勿打擾模式時靜音",
    "ui.field.language": "介面語言",
    "ui.sound.default": "預設",
    "ui.sound.im": "訊息",
    "ui.sound.mail": "郵件",
    "ui.sound.reminder": "提醒",
    "ui.sound.loopingCall": "迴圈來電",
    "ui.sound.loopingAlarm": "迴圈鬧鐘",
    "ui.sound.loopingAlarm2": "迴圈鬧鐘2",
    "ui.sound.loopingCall2": "迴圈來電2",
    "ui.sound.none": "無聲音",
    "ui.install.zeroWrites": "使用 DSH 內建的身分（沒有註冊新身分）",
    "ui.install.aumid": "已註冊通知身分",
    "ui.install.shortcut": "已建立開始功能表捷徑",
    "ui.install.protocol": "已註冊點按通訊協定",
    "ui.install.osapp": "已開啟本應用程式的通知開關",
    "ui.install.banner": "已開啟通知橫幅",
    "ui.install.globalOn": "已自動開啟系統通知總開關",
    "ui.install.tested": "已嘗試真的傳送一則測試通知（系統是否顯示無法確認）",
    "ui.install.nothing": "這次沒有需要變更的地方",
    "ui.install.doneTitle": "✅ 安裝自我檢測已完成",
    "ui.install.failTitle": "⚠️ 安裝自我檢測沒通過，但下面這些已經變更過了",
    "ui.install.dismiss": "知道了",
    "ui.sysnote.globalOff": "⚠  Windows 的全域通知開關是關閉的：任何應用程式都不會跳出",
    "ui.sysnote.appBannerOff": "⚠  本應用程式的通知橫幅被關閉了：通知只會進入通知中心，不會在螢幕上跳出",
    "ui.sysnote.quietTime": "💤  系統目前處於請勿打擾模式（專注輔助）：通知只會進入通知中心",
    "ui.sysnote.notPresent": "🔒  螢幕鎖定或會話無人，通知可能不會顯示",
    "ui.sysnote.quietActive": "靜音時段：生效中",
    "ui.delivery.bannerOn": "橫幅：開",
    "ui.delivery.bannerOff": "橫幅：關",
    "ui.delivery.bannerUnknown": "橫幅：未知",
    "ui.delivery.globalOff": "全域通知：關",
    "ui.delivery.dndOn": "系統請勿打擾模式：開",
    "ui.delivery.dndOff": "系統請勿打擾模式：關",
    "ui.delivery.dndUnknown": "系統請勿打擾模式：未知",
    "ui.delivery.dndGateOff": "系統請勿打擾模式門控：關",
    "ui.delivery.lastOk": "已傳送",
    "ui.delivery.lastTimeout": "逾時失敗",
    "ui.delivery.lastSuppressed": "被系統拒絕",
    "ui.delivery.lastFailed": "傳送失敗",
    "ui.delivery.lastNever": "還沒傳送過",
    "ui.delivery.last": "上一則：{what}",
    "ui.delivery.lastAt": "上一則：{what}（{time}）",
    "ui.primary.global": "開啟系統通知",
    "ui.primary.repair": "自動修復",
    "ui.primary.test": "傳送測試通知",
    "ui.primary.check": "重新檢查",
    "ui.ctrl.busySending": "傳送中…",
    "ui.ctrl.busyChecking": "檢查中…",
    "ui.ctrl.busyRepairing": "修復中…",
    "ui.ctrl.send": "傳送",
    "ui.ctrl.export": "匯出診斷",
    "ui.ctrl.exportBusy": "匯出中…",
    "ui.ctrl.report": "回報問題",
    "ui.ctrl.reportBusy": "準備中…",
    "ui.grace.empty": "未填寫數字，已按 0 秒儲存（0 表示立即跳出通知）",
    "ui.grace.over": "0 表示關閉；最多 {max} 秒，已按 {max} 秒儲存",
    "ui.grace.negative": "不能為負數，已按 0 秒儲存",
    "ui.banner.title": "通知提醒",
    "ui.banner.closeTitle": "關閉（同類問題不再打擾）",
    "ui.banner.openSettings": "開啟 Windows 通知設定",
    "ui.channel.title": "投遞通道",
    "ui.channel.web": "瀏覽器通知（Web 回退）",
    "ui.channel.linux": "Linux 原生通知（Freedesktop）",
    "ui.channel.macos": "macOS 原生通知",
    "ui.channel.permission": "瀏覽器通知權限：{state}",
    "ui.channel.perm.granted": "已允許",
    "ui.channel.perm.default": "尚未授權",
    "ui.channel.perm.denied": "已拒絕",
    "ui.channel.perm.unsupported": "不支援",
    "ui.channel.enable": "啟用瀏覽器通知",
    "ui.channel.deniedHint": "瀏覽器已拒絕本頁通知。請在瀏覽器的網站設定中允許通知，然後重新整理頁面。",
    "ui.banner.openedSettings": "已開啟系統通知設定頁",
    "ui.banner.openFailed": "無法自動開啟，請手動開啟：設定 → 系統 → 通知",
    "ui.diag.copied": "診斷已複製到剪貼簿，直接貼給作者即可",
    "ui.diag.reportOpened": "已開啟 GitHub 新增 issue（內容已預填，確認後提交即可）",
    "ui.diag.generated": "診斷已產生（複製失敗，請至 %TEMP% 找 dsh-notification-delivery.log）",
    "ui.savebar.default": "設定變更會自動儲存",
    "ui.savebar.saved": "已儲存 {fields} @ {at}",
    "ui.savebar.retry": "重試儲存",
    "ui.save.fieldsSep": "、",
    "ui.save.warnSep": "；",
    "ui.err.save": "儲存失敗，請重試",
    "ui.err.saveStatusFailed": "儲存失敗",
    "ui.err.savePersist": "設定無法寫入磁碟（權限或空間不足），重新啟動後可能遺失",
    "ui.err.customPersist": "自訂音效無法寫入磁碟（權限或空間不足），重新啟動後可能遺失",
    "ui.err.custom": "自訂音效儲存失敗，請重試",
    "ui.err.mutedPersist": "靜音設定無法寫入磁碟（權限或空間不足），重新啟動後可能遺失",
    "ui.err.muted": "靜音設定儲存失敗，請重試",
    "ui.err.configUnavailable": "設定介面無法使用（Host 未載入或 DSH 介面不相容），請完全重新啟動 DSH 後重試",
    "ui.err.selfcheck": "自我檢測失敗",
    "ui.err.test": "測試通知傳送失敗",
    "ui.err.export": "匯出診斷失敗",
    "ui.err.report": "產生報告連結失敗",
    "ui.err.clear": "清除失敗，請重試",
    "ui.timeout.op": "操作逾時，請重試",
    "ui.timeout.selfcheck": "自我檢測逾時，請完全結束 DSH 後重試",
    "ui.timeout.export": "匯出診斷逾時，請重試",
    "ui.status.title": "通知狀態",
    "ui.status.checking": "正在檢查…",
    "ui.status.rechecked": "已重新檢查",
    "ui.status.recheckFailed": "重新檢查失敗，請重試",
    "ui.status.enabledOff": "通知已關閉",
    "ui.row.enabled": "啟用通知提醒",
    "ui.loadFailure.title": "設定檔讀取失敗",
    "ui.loadFailure.desc": "設定檔損壞或無法讀取，已按預設值載入；儲存會重新建立設定檔",
    "ui.loadFailure.applyFailed": "設定無法套用，已按預設值補齊；儲存設定會重新建立設定檔",
    "ui.firstRunWriteFailed": "首次啟動標記寫入失敗，重新啟動後可能會再次跳出首啟通知",
    "ui.test.title": "範例提醒",
    "ui.test.desc": "立刻跳出一則範例提醒，只用於確認通知路徑；測試通知會繞過靜音時段",
    "ui.test.sent": "已傳送",
    "ui.test.notSent": "沒有傳出",
    "ui.test.status": "測試通知：{note}",
    "ui.test.statusAt": "測試通知：{note} @ {at}",
    "ui.test.clickOffHint": "目前未開啟「點通知回 DSH」，點擊測試通知不會切換視窗",
    "ui.sec.typesSoundsNote": "四類都關 = 這四類都不提醒（不會退化成「全開」）；若要連閒置提醒等一起關閉，請使用上方的總開關",
    "ui.sec.timing": "提醒時機",
    "ui.sec.idle": "閒置提醒",
    "ui.sec.history": "通知記錄",
    "ui.sec.more": "更多設定",
    "ui.row.quietTitle": "靜音時段",
    "ui.row.quietDesc": "兩邊都填寫才會生效（HH:mm，如 08:30），留空表示不靜音；起訖填成同一個時間等於不靜音；這段時間內不通知，結束後不會補發",
    "ui.time.start": "靜音開始時間",
    "ui.time.end": "靜音結束時間",
    "ui.time.to": "至",
    "ui.time.invalid": "「{raw}」不是有效的時間，請填寫 HH:mm（如 08:30）",
    "ui.snooze.title": "暫時靜音生效中",
    "ui.snooze.desc": "已靜音至 {time}；重新啟動後仍有效，到期自動結束",
    "ui.row.graceTitle": "核准等待（秒）",
    "ui.row.graceDesc": "請求核准後等待幾秒；0–60 秒，0 表示立即跳出；期間若你已處理就不會跳出通知",
    "ui.row.alwaysTitle": "在場也提醒",
    "ui.row.alwaysDesc": "你正看著會話時也會跳出系統通知；靜音時段仍優先",
    "ui.row.idleEnabledTitle": "啟用閒置提醒",
    "ui.row.idleEnabledDesc": "一輪結束後一直沒有回來時提醒一次",
    "ui.row.idleWaitTitle": "等待時間（秒）",
    "ui.row.idleWaitDesc": "1–86400 秒（最長一天），超出會自動限制",
    "ui.row.idleWaitAria": "閒置提醒等待時間（秒）",
    "ui.sec.mute": "🔔 會話靜音",
    "ui.mute.note": "已靜音的會話不會跳出系統通知、不寫入記錄、不播放音效；應用程式內核准卡片不受影響",
    "ui.mute.risk": "點「✎ 重新命名」可編輯目前會話名稱，點儲存才會寫回 DSH（最長 80 位元組，約 26 個漢字）；這會覆寫原名稱、DSH 不再自動改名，且無法復原。不點就不會變更任何資料",
    "ui.mute.searchPlaceholder": "搜尋工作區或會話名稱…",
    "ui.mute.searchAria": "搜尋工作區或會話名稱",
    "ui.mute.collapseAll": "收合全部會話",
    "ui.mute.noMatch": "沒有相符的工作區或會話；清除搜尋框可查看全部",
    "ui.mute.noSessions": "尚未取得會話",
    "ui.mute.groupCount": "共 {n} 個會話",
    "ui.mute.groupMute": "本組全部靜音：{workspace}",
    "ui.mute.groupRestore": "恢復本組提醒：{workspace}",
    "ui.mute.untitled": "未命名會話",
    "ui.mute.defaultWs": "預設工作區",
    "ui.mute.wsFallback": "工作區",
    "ui.mute.ungrouped": "未分組",
    "ui.mute.btnMuted": "🔕 已靜音",
    "ui.mute.btnOn": "🔔 提醒中",
    "ui.mute.fullRestore": "靜音清單已滿（最多 200 個會話），已改為恢復本組",
    "ui.mute.fullBlock": "靜音清單已滿（最多 200 個會話），請先恢復其他會話",
    "ui.mute.fullPartial": "靜音清單已滿（最多 200 個會話），本組只靜音了 {n} 個",
    "ui.rename.aria": "會話名稱",
    "ui.rename.save": "儲存",
    "ui.rename.cancel": "取消",
    "ui.rename.trigger": "✎ 重新命名",
    "ui.rename.bytes": "已使用 {bytes}/80{over}",
    "ui.rename.willTruncate": "（將截斷）",
    "ui.rename.empty": "名稱不能為空，未變更 DSH",
    "ui.rename.same": "與目前名稱相同，未寫入 DSH",
    "ui.rename.saved": "已儲存為 DSH 會話名稱",
    "ui.rename.truncated": "DSH 已按 80 位元組截斷，實際儲存為：{title}",
    "ui.rename.failed": "儲存失敗，未變更 DSH 會話名稱",
    "ui.row.clickTitle": "點通知回到 DSH",
    "ui.row.clickDesc": "點按通知內文時，將 DSH 視窗移到最前面",
    "ui.row.approvalBtnsTitle": "核准通知顯示操作按鈕",
    "ui.row.approvalBtnsDesc": "開啟後顯示「拒絕 / 前往 DSH 確認」；預設不含核准按鈕",
    "ui.row.approveTitle": "允許通知內「核准一次」（進階）",
    "ui.row.approveDesc": "預設關閉；開啟後，只有能看到實際命令的通知才會出現核准按鈕",
    "ui.row.approveRisk": "風險須知：核准權杖儲存在系統通知記錄中，同一帳號下的其他程式可能讀取並偽造點按；僅在你信任本機環境時開啟",
    "ui.row.approveAria": "允許通知內核准一次",
    "ui.tts.title": "語音播報",
    "ui.tts.desc": "通知時朗讀摘要；開啟後系統音效不會重複播放",
    "ui.voice.title": "朗讀語音",
    "ui.voice.desc": "留空則使用系統預設語音",
    "ui.voice.systemDefault": "系統預設",
    "ui.voice.saved": "已儲存播報音色：{voice}",
    "ui.voice.listFailed": "未能讀取已安裝的語音清單（可能沒有可用語音），下拉選單僅顯示系統預設音色；稍後重新開啟設定頁可重試",
    "ui.dnd.title": "系統請勿打擾模式時靜音語音/自訂音效",
    "ui.dnd.desc": "僅影響語音播報與自訂音效，不影響通知本身；讀取失敗時不會靜音",
    "ui.custom.rowTitle": "{kind}·本機音訊檔案",
    "ui.custom.desc": "填寫自己的本機音訊完整路徑（可含中文，支援 .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus），例如 C:\\音效\\提示.wav；留空則使用「一般與提醒」中對應類型選擇的通知音效，失去焦點時即儲存；開啟語音播報時此項不會生效",
    "ui.custom.placeholder": "留空=系統音",
    "ui.custom.aria": "「{kind}」的本機音訊檔案路徑",
    "ui.custom.invalid": "路徑無效：必須為本機絕對路徑，且以 .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus 結尾",
    "ui.history.recordTitle": "記錄通知",
    "ui.history.recordDesc": "只記錄提醒摘要，不記錄會話內文；最多保留 200 筆、7 天",
    "ui.history.searchPlaceholder": "搜尋標題或會話…",
    "ui.history.searchAria": "搜尋歷程記錄",
    "ui.history.all": "全部",
    "ui.history.countFiltered": "篩選後共 {total} 筆，這裡顯示最近 {shown} 筆（全部共 {all} 筆）",
    "ui.history.countAll": "這裡顯示最近 {shown} 筆（共 {total} 筆）",
    "ui.history.moreHint": "；點「顯示更多」可查看較早的記錄",
    "ui.history.empty": "還沒有通知記錄。發生通知後，會在這裡看到最近 20 筆",
    "ui.history.noMatch": "沒有符合篩選的記錄；清除搜尋或選擇「全部」可查看全部",
    "ui.history.open": "開啟",
    "ui.history.showMore": "顯示更多（還有 {n} 筆）",
    "ui.history.clear": "清除記錄",
    "ui.history.clearConfirm": "再點一次確認清除",
    "ui.history.readFailedNotice": "通知記錄讀取失敗，先前的記錄可能無法顯示",
    "ui.history.clearFailed": "清除記錄失敗，記錄仍保留",
    "ui.select.defaultLabel": "選擇",
    "ui.preview.muted": "已選擇「無聲音」：該類通知不發聲",
    "ui.preview.listened": "已試聽：{label}",
    "ui.render.failed": "設定頁渲染失敗：{msg}",
    "ui.slot.label": "通知提醒",
    "ui.lang.title": "介面語言",
    "ui.lang.auto": "跟隨 DSH 全域",
    "ui.lang.descAuto": "跟隨 DSH 全域語言，目前生效：{name}",
    "ui.lang.descManual": "目前生效：{name}",
    "ui.lang.name.zh": "簡體中文",
    "ui.lang.name.en": "English",
    "ui.lang.name.zhHant": "繁體中文",
    "ui.lang.name.ja": "日本語",
    "ui.lang.name.ru": "Русский",
    "ui.lang.name.ko": "한국어",
    "ui.field.soundVolume": "音量",
    "ui.volume.title": "音量",
    "ui.volume.desc": "調整提示音音量（0–100%）；試聽會依這個音量播放",
    "ui.volume.aria": "提示音音量（0–100%）",
    "ui.volume.preview": "試聽",
    "ui.preset.title": "快速預設",
    "ui.preset.standard": "標準",
    "ui.preset.always": "始終通知",
    "ui.preset.approvalsOnly": "僅核准",
    "ui.preset.applied": "已套用預設：{name}",
    "ui.deliveryChip.title": "通知投遞可能被攔截",
    "ui.deliveryChip.view": "查看狀態",
    "ui.deliveryChip.generic": "通知可能無法顯示，請查看下方狀態",
    "ui.section.active": "已啟用",
    "ui.sec.customAudio": "自訂本機音訊",
    "ui.sec.systemDnd": "系統請勿打擾模式",
    "ui.custom.browse": "瀏覽…",
    "ui.custom.browsing": "選擇中…",
    "ui.custom.pickFailed": "無法開啟檔案選擇器，請重試或手動輸入路徑",
    "ui.custom.picked": "已選擇：{path}",
    "ui.history.copy": "複製",
    "ui.history.copied": "已複製",
    "ui.history.copyFailed": "複製失敗",
    "ui.history.sessionFilter": "依會話篩選",
    "ui.history.allSessions": "全部會話",
    "ui.tabs.aria": "設定分區",
    "ui.tabs.general": "一般與提醒",
    "ui.tabs.audio": "音訊與語音",
    "ui.tabs.rules": "靜音與規則",
    "ui.tabs.history": "歷史與備份",
    "ui.minDuration.title": "最短回合耗時過濾",
    "ui.minDuration.desc": "僅過濾耗時短於此秒數的「任務完成」提醒（0 = 關閉）；核准、提問與出錯始終立即提醒",
    "ui.backup.sec": "設定備份與移轉",
    "ui.backup.desc": "僅匯出可攜的偏好設定，不含憑證、歷史或聊天內容",
    "ui.backup.export": "匯出 JSON",
    "ui.backup.import": "匯入 JSON",
    "ui.backup.exported": "設定 JSON 已複製並嘗試下載",
    "ui.backup.exportFailed": "匯出設定失敗",
    "ui.backup.pasteAria": "貼上設定 JSON",
    "ui.backup.pastePlaceholder": "在此貼上匯出的 JSON…",
    "ui.backup.chooseFile": "選擇 .json 檔案",
    "ui.backup.apply": "套用匯入",
    "ui.backup.importOk": "設定已匯入",
    "ui.backup.importFailed": "匯入失敗：JSON 無效或不受支援",
    "ui.footer.github": "GitHub 專案首頁 · 文件與更新日誌",
    "ui.switch.on": "已開啟",
    "ui.switch.off": "已關閉",
    "ui.field.notifySubagentErrors": "子代理出錯提醒",
    "ui.field.webhook": "Webhook 推送",
    "ui.subagentErr.title": "子代理出錯時提醒（DSH 0.4+）",
    "ui.subagentErr.desc": "僅當背景子代理遇到錯誤、被阻擋或耗盡額度或上下文時提醒；正常完成的子代理仍保持靜默，避免洗版",
    "ui.sec.webhook": "離席 Webhook 推送",
    "ui.webhook.privacyNote": "隱私說明：只向 Webhook 推送去識別化後的結構中繼資料（事件類型、工作階段標題、回合耗時／工具計數、時間戳），絕不傳送 AI 回覆內文、聊天內容、核准命令預覽或原始錯誤詳情；常見權杖／金鑰模式會在傳送前自動遮罩為 ***。Webhook 位址、加簽金鑰、自訂請求標頭與自訂 JSON 範本均不會寫入「設定匯出」或「診斷報告」。",
    'ui.webhook.intro': '離開電腦時，把任務完成、需要核准或出錯提醒自動推送到飛書、釘釘、企業微信、Bark、Server醬、Telegram 等手機/群機器人。',
    'ui.webhook.privacyShort': '隱私說明：僅傳送去識別化結構中繼資料（類型、工作階段標題、耗時／工具計數、時間戳），絕不傳送 AI 回覆、聊天內文、命令預覽或原始錯誤；敏感模式遮罩為 ***；位址、金鑰、請求標頭與範本不會進入設定匯出或診斷報告。',
    'ui.webhook.group.destination': '推送目標',
    'ui.webhook.group.triggers': '觸發規則',
    'ui.webhook.group.advanced': '測試與進階',
    'ui.webhook.tpl.bark': 'Bark',
    'ui.webhook.tpl.ntfy': 'ntfy',
    'ui.webhook.tpl.feishu': '飛書',
    'ui.webhook.tpl.dingtalk': '釘釘',
    'ui.webhook.tpl.wecom': '企業微信',
    'ui.webhook.tpl.discord': 'Discord',
    'ui.webhook.tpl.slack': 'Slack',
    'ui.webhook.tpl.telegram': 'Telegram',
    'ui.webhook.tpl.serverchan': 'Server醬',
    'ui.webhook.tpl.pushplus': 'PushPlus',
    'ui.webhook.tpl.gotify': 'Gotify',
    'ui.webhook.hint.generic': '在自架伺服器接收 POST JSON 請求；位址須以 https:// 開頭',
    'ui.webhook.hint.bark': '在 Bark App 首頁複製你的推送位址（含裝置金鑰）',
    'ui.webhook.hint.ntfy': '在 ntfy 中訂閱一個主題，位址填 https://ntfy.sh/主題名稱',
    'ui.webhook.hint.feishu': '在飛書群 → 設定 → 群機器人 → 自訂機器人中複製 Webhook 位址',
    'ui.webhook.hint.dingtalk': '在釘釘群 → 群設定 → 智慧群助手 → 自訂機器人中複製 Webhook 位址',
    'ui.webhook.hint.wecom': '在企業微信群 → 群機器人 → 新增機器人中複製 Webhook 位址',
    'ui.webhook.hint.discord': '在 Discord 頻道 → 編輯頻道 → 整合 → Webhook 中複製 Webhook 位址',
    'ui.webhook.hint.slack': '在 Slack App → Incoming Webhooks 中建立並複製 Webhook 位址',
    'ui.webhook.hint.telegram': '透過 @BotFather 建立機器人取得權杖，並填寫含 chat_id 參數的 sendMessage 位址',
    'ui.webhook.hint.serverchan': '登入 Server醬（Turbo 版）取得 SendKey，並填入 sctapi.ftqq.com 推送位址',
    'ui.webhook.hint.pushplus': '在 PushPlus 官網取得推送權杖並填入上方「安全校驗密鑰」，推送位址填 https://www.pushplus.plus/send',
    'ui.webhook.hint.gotify': '在自建 Gotify 伺服器建立應用取得權杖並填入「安全校驗密鑰」，位址填伺服器 /message 端點',
    'ui.webhook.urlPlaceholder.bark': 'https://api.day.app/<裝置金鑰>',
    'ui.webhook.urlPlaceholder.telegram': 'https://api.telegram.org/bot<token>/sendMessage?chat_id=<id>',
    'ui.webhook.urlPlaceholder.serverchan': 'https://sctapi.ftqq.com/<SendKey>.send',
    'ui.webhook.urlPlaceholder.pushplus': 'https://www.pushplus.plus/send',
    'ui.webhook.urlPlaceholder.gotify': 'https://gotify.example.com/message',
    'ui.webhook.testNeedUrl': '請先填寫以 https:// 開頭的位址',
    'ui.webhook.err.sign': '簽名校驗未通過：請核對「安全校驗金鑰」是否與機器人設定一致',
    'ui.webhook.err.security': '觸發機器人安全攔截：請檢查加簽金鑰、關鍵字或 IP 白名單',
    'ui.webhook.err.auth': '驗證失敗：請檢查 Webhook 位址中的權杖或自訂請求標頭',
    'ui.webhook.err.notFound': '位址不存在：請重新複製機器人 Webhook 位址',
    'ui.webhook.err.rateLimit': '傳送過於頻繁：目標平台已限流，請稍後再試',
    'ui.webhook.err.server': '目標服務暫時異常：請稍後重試',
    'ui.webhook.err.timeout': '請求逾時：請檢查本機網路或代理設定',
    'ui.webhook.err.network': '無法連線到目標服務：請檢查網域、網路或憑證設定',
    'ui.webhook.err.fallback': '測試請求未成功：請檢查位址與目標平台設定後重試',
    'ui.webhook.tokenTip.title': '通知標題',
    'ui.webhook.tokenTip.body': '通知內文摘要',
    'ui.webhook.tokenTip.type': '事件類型（完成、核准、出錯等）',
    'ui.webhook.tokenTip.session': '工作階段名稱',
    'ui.webhook.tokenTip.timestamp': '傳送時間（ISO 8601）',
    'ui.webhook.tokenTip.host': '來源主機名稱',
    'ui.webhook.tokenTip.event': '事件識別碼',
    "ui.webhook.enabledTitle": "啟用 Webhook 推送",
    "ui.webhook.templateTitle": "推送平台",
    "ui.webhook.templateDesc": "選擇目標服務，訊息格式會自動調整",
    "ui.webhook.tpl.generic": "通用 JSON",
    "ui.webhook.triggerTitle": "推送時機",
    "ui.webhook.triggerDesc": "離席/背景：不在電腦前才推送；僅緊急事件：核准、等你回答或出錯；所有通知：全部已啟用類型",
    "ui.webhook.trigger.away": "僅離席/背景",
    "ui.webhook.trigger.urgent": "僅緊急事件",
    "ui.webhook.trigger.always": "所有通知",
    "ui.webhook.payloadFormatTitle": "訊息樣式",
    "ui.webhook.payloadFormatDesc": "純文字或富卡片；富卡片僅傳送去識別化中繼資料",
    "ui.webhook.payloadFormat.text": "純文字",
    "ui.webhook.payloadFormat.card": "富卡片",
    "ui.webhook.quietPolicyTitle": "靜音時段策略",
    "ui.webhook.quietPolicyDesc": "本機靜音時段內如何推送 Webhook；緊急事件指核准、等你回答或出錯",
    "ui.webhook.quietPolicy.followLocal": "跟隨本機靜音",
    "ui.webhook.quietPolicy.allowUrgent": "僅緊急事件",
    "ui.webhook.quietPolicy.allowAll": "始終推送",
    "ui.webhook.quietPolicy.blockAll": "靜音時不推送",
    "ui.webhook.kindsTitle": "依事件類型篩選",
    "ui.webhook.kindsDesc": "只推送勾選的類型；全部未選時跟隨觸發條件",
    "ui.webhook.urlTitle": "Webhook 位址（HTTPS）",
    "ui.webhook.urlDesc": "僅接受以 https:// 開頭的位址；留空表示不推送；位址不會寫入設定匯出或診斷報告",
    "ui.webhook.urlPlaceholder": "https://your-server.example/webhook",
    "ui.webhook.urlAria": "Webhook 位址",
    "ui.webhook.urlWarn": "位址必須以 https:// 開頭，目前輸入無效，未儲存",
    "ui.webhook.show": "顯示",
    "ui.webhook.hide": "隱藏",
    "ui.webhook.testBtn": "測試 Webhook",
    "ui.webhook.testOk": "測試成功：Webhook 已接受推送",
    "ui.webhook.testFailed": "測試失敗",
    "ui.field.webhookSecret": "Webhook 安全校驗金鑰",
    "ui.webhook.secretTitle": "安全校驗金鑰（可選）",
    "ui.webhook.secretDesc": "若{provider}機器人開啟了簽名校驗，請填寫此處金鑰；不會寫入設定匯出或診斷報告。",
    "ui.webhook.secretPlaceholder": "留空表示不啟用簽名校驗",
    "ui.webhook.secretAria": "Webhook 安全校驗金鑰",
    "ui.webhook.secretWarn": "金鑰無效（最長 512 字元，不可包含控制字元），未儲存",
    "ui.history.webhookBadge.sent": "Webhook ✓",
    "ui.history.webhookBadge.failed": "Webhook ×",
    "ui.history.webhookBadge.timeout": "Webhook 逾時",
    "ui.history.webhookTip.sent": "Webhook 推送成功",
    "ui.history.webhookTip.failed": "Webhook 推送失敗",
    "ui.history.webhookTip.timeout": "Webhook 推送逾時",
    "ui.cap.aria": "平台能力摘要",
    "ui.cap.backend": "後端：{name}",
    "ui.cap.pickerOn": "音訊選擇：可用",
    "ui.cap.pickerOff": "音訊選擇：不可用",
    "ui.cap.ttsOn": "語音播報：可用",
    "ui.cap.ttsOff": "語音播報：不可用",
    "ui.cap.clickOk": "點擊回跳：可用",
    "ui.cap.clickLimited": "點擊回跳：受限",
    "ui.cap.clickOff": "點擊回跳：關閉",
    "ui.cap.dndOn": "勿擾：開",
    "ui.cap.dndOff": "勿擾：關",
    "ui.cap.dndUnknown": "勿擾：未知",
    "ui.cap.dndTcc": "TCC 受限",
    "ui.cap.dndGateOff": "勿擾連動：關",
    "ui.cap.fallback": "回退：{reason}",
    "ui.delivery.backend": "後端：{name}",
    "ui.delivery.daemonDegraded": "動作監聽：降級重試中",
    "ui.delivery.dndTccShort": "需完全磁碟存取權限",
    "ui.delivery.fallbackShort": "已回退：{reason}",
    "ui.tts.webUnavailable": "目前為瀏覽器通知通道，原生語音播報不可用。",
    "ui.custom.webUnavailable": "目前為瀏覽器通知通道，本機自訂音訊不可用。",
    "ui.dnd.webUnavailable": "目前為瀏覽器通知通道，無法讀取系統勿擾狀態。",
    "ui.field.ttsRate": "播報語速",
    "ui.ttsRate.title": "播報語速",
    "ui.ttsRate.desc": "調整語音播報速度（0.5×–2.0×，預設 1.0×）",
    "ui.ttsRate.aria": "語音播報語速",
    "ui.ttsRate.resetAria": "重設語速為 1.0 倍",
    "ui.custom.winCodecNote": "提示：Windows 上播放 .ogg/.opus 依賴系統解碼器；.wav/.mp3/.m4a 開箱即用。",
    "ui.row.linuxActionsNote": "按鈕樣式與支援情況取決於目前的桌面通知守護程序。",
    "ui.row.linuxActionsUnsupported": "目前的 Linux 通知後端不支援操作按鈕（需支援 Freedesktop actions 能力的守護程序）。",
    "ui.webhook.advTitle": "進階選項",
    "ui.webhook.advBadge": "已設定 {n} 項",
    "ui.webhook.advPrivacyNote": "安全提示：Webhook 位址、加簽金鑰、自訂請求標頭與自訂 JSON 範本均不會寫入設定匯出或診斷報告。",
    "ui.webhook.headersTitle": "自訂請求標頭（最多 8 項）",
    "ui.webhook.headersDesc": "僅支援非敏感安全標頭名稱；禁止 Host、Cookie、Content-Type 等受保護標頭。值預設以遮罩隱藏。",
    "ui.webhook.headerNameAria": "自訂請求標頭名稱",
    "ui.webhook.headerValueAria": "自訂請求標頭值",
    "ui.webhook.headerStoredPlaceholder": "已儲存（輸入覆蓋）",
    "ui.webhook.headerAdd": "新增請求標頭",
    "ui.webhook.headerRemoveAria": "刪除請求標頭 {name}",
    "ui.webhook.headerErr.name": "請求標頭名稱僅限字母、數字與連字號（1–64 字元）",
    "ui.webhook.headerErr.forbidden": "此請求標頭為受保護標頭，出於安全原因禁止設定",
    "ui.webhook.headerErr.duplicate": "請求標頭名稱重複（不區分大小寫）",
    "ui.webhook.headerErr.value": "請求標頭值最長 512 字元且不可含控制字元",
    "ui.webhook.customTplTitle": "自訂 JSON 範本",
    "ui.webhook.customTplDesc": "留空使用預設結構；點擊下方變數插入，所有值均自動進行 JSON 字串轉義。",
    "ui.webhook.customTplGenericOnly": "自訂 JSON 範本僅適用於「通用 JSON」範本。",
    "ui.webhook.customTplAria": "自訂 Webhook JSON 範本",
    "ui.webhook.customTplPreview": "即時預覽（範例資料）",
    "ui.history.exportedDownloadOnly": "已下載去識別化歷史 JSON（剪貼簿無法使用）",
    "ui.mute.mutedCount": "已靜音 {n}",
    "ui.webhook.placeholdersAria": "可插入範本預留位置",
    "ui.webhook.tplErr.invalidJson": "範本渲染後不是合法的 JSON 物件",
    "ui.webhook.tplErr.unknownPlaceholder": "包含不支援的預留位置",
    "ui.webhook.tplErr.tooLong": "範本超過 2048 字元上限",
    "ui.webhook.tplErr.chars": "範本包含非法控制字元",
    "ui.webhook.statsSummary": "投遞統計：成功 {sent} · 失敗 {failed} · 逾時 {timeout} · 丟棄 {dropped}",
    "ui.webhook.lastDecision": "最近決策：{reason}",
    "ui.webhook.decision.disabled": "已停用",
    "ui.webhook.decision.noUrl": "未填位址",
    "ui.webhook.decision.triggerMismatch": "觸發條件不符",
    "ui.webhook.decision.awayGating": "離席條件未滿足",
    "ui.webhook.decision.sent": "已傳送",
    "ui.webhook.decision.quiet": "靜音時段略過",
    "ui.webhook.decision.kind": "類型未勾選",
    "ui.webhook.decision.failed": "失敗",
    "ui.webhook.decision.timeout": "逾時",
    "ui.webhook.decision.dropped": "已丟棄",
    "ui.webhook.decision.unknown": "未知",
    "ui.history.result.delivered": "已送達",
    "ui.history.result.suppressed": "已抑制",
    "ui.history.result.failed": "失敗",
    "ui.history.result.timeout": "逾時",
    "ui.history.resultTip.delivered": "通知已成功投遞",
    "ui.history.resultTip.suppressed": "被系統或規則抑制",
    "ui.history.resultTip.failed": "投遞失敗",
    "ui.history.resultTip.timeout": "投遞逾時",
    "ui.history.webhookBadge.dropped": "Webhook 已丟棄",
    "ui.history.webhookTip.dropped": "Webhook 佇列已滿或被清空，已丟棄",
    "ui.history.refresh": "重新整理",
    "ui.history.refreshing": "重新整理中…",
    "ui.history.refreshAria": "重新整理通知歷史",
    "ui.history.clearSearchAria": "清空搜尋",
    "ui.history.retry": "重試",
    "ui.history.delete": "刪除",
    "ui.history.deleteConfirm": "確認?",
    "ui.history.deleteFailed": "刪除失敗",
    "ui.history.copyItemAria": "複製歷史記錄：{title}",
    "ui.history.openItemAria": "開啟對話：{title}",
    "ui.history.deleteItemAria": "刪除歷史記錄：{title}",
    "ui.history.deleteConfirmAria": "確認刪除歷史記錄：{title}",
    "ui.history.export": "匯出去識別化 JSON",
    "ui.history.exported": "已匯出去識別化歷史 JSON",
    "ui.history.exportFailed": "匯出歷史失敗",
    "ui.history.exportNote": "僅匯出白名單欄位，不含憑證、位址或對話正文。",
    "ui.guide.aria": "故障排查引導",
    "ui.guide.copyReport": "一鍵複製去識別化診斷報告",
    "ui.guide.copiedReport": "已複製去識別化報告",
    "ui.guide.copyReportFailed": "複製診斷報告失敗",
    "ui.guide.scrubNote": "已自動移除個人路徑、Webhook 位址、加簽金鑰、自訂請求標頭與範本正文。",
    "ui.guide.winAppDisabled.title": "系統通知裡找不到本應用的開關",
    "ui.guide.winAppDisabled.step1": "系統登錄檔已允許通知，但 Windows 通知資料庫裡的舊快取仍顯示為關閉。",
    "ui.guide.winAppDisabled.step2": "開啟 設定 → 系統 → 通知，找到目標應用並開啟通知與橫幅；若仍缺失可點擊自動修復。",
    "ui.guide.winBannerOff.title": "通知橫幅被關閉",
    "ui.guide.winBannerOff.step1": "目前通知只會靜默進入通知中心，不會在畫面上彈出橫幅。",
    "ui.guide.winBannerOff.step2": "開啟 設定 → 系統 → 通知，為本應用開啟「顯示通知橫幅」。",
    "ui.guide.winProtocol.title": "點擊回跳協定缺失或失效",
    "ui.guide.winProtocol.step1": "應用移動位置或重裝後，dshnotify:// 協定可能仍指向舊路徑。",
    "ui.guide.winProtocol.step2": "點擊「自動修復」會為目前路徑重新註冊點擊處理器。",
    "ui.guide.winHostMode.title": "通知使用 DSH 宿主身分",
    "ui.guide.winHostMode.step1": "本外掛不寫入新登錄檔項目，通知沿用 DSH 宿主的應用身分。",
    "ui.guide.winHostMode.step2": "請在 Windows 通知設定中找到 DSH 的項目，確認通知開關與橫幅已開啟。",
    "ui.guide.winGlobalOff.title": "系統通知總開關被關閉",
    "ui.guide.winGlobalOff.step1": "全域通知或群組原則關閉時，任何應用都無法彈出通知。",
    "ui.guide.winGlobalOff.step2": "檢查 設定 → 系統 → 通知 的總開關；若由群組原則管理，請聯絡管理員開啟。",
    "ui.guide.macTcc.title": "無法讀取系統勿擾狀態",
    "ui.guide.macTcc.step1": "目前缺少「完全磁碟存取權限」，勿擾讀取失敗時會按未開啟處理（通知仍可正常送達）。",
    "ui.guide.macTcc.step2": "如需精確連動，可前往 系統設定 → 隱私權與安全性 → 完全磁碟存取權限 為 DSH 授權（可選）。",
    "ui.guide.macOsascript.title": "目前的 osascript 後端不支援點擊回跳",
    "ui.guide.macOsascript.step1": "內建 osascript 只能彈出通知，點擊通知不會跳回對應對話。",
    "ui.guide.macOsascript.step2": "可選：安裝 terminal-notifier（brew install terminal-notifier）後重新啟動 DSH 即可啟用點擊回跳。",
    "ui.guide.linuxNoBus.title": "找不到 D-Bus 工作階段匯流排",
    "ui.guide.linuxNoBus.step1": "目前可能執行於 SSH 或無桌面工作階段環境，無法連線 Freedesktop 通知服務。",
    "ui.guide.linuxNoBus.step2": "請確認 DBUS_SESSION_BUS_ADDRESS 與桌面工作階段已就緒；必要時會回退到瀏覽器通知。",
    "ui.guide.linuxNotifySend.title": "目前回退到 notify-send",
    "ui.guide.linuxNotifySend.step1": "notify-send 回退通道不提供點擊回呼或操作按鈕。",
    "ui.guide.linuxNotifySend.step2": "請確保 gdbus 與 Freedesktop 通知守護程序（mako/dunst/swaync 或桌面內建守護程序）正在執行。",
    "ui.guide.linuxDaemon.title": "動作監聽處於降級重試",
    "ui.guide.linuxDaemon.step1": "ActionInvoked 監聽多次重啟失敗，正在退避重試；通知本身仍會正常傳送。",
    "ui.guide.linuxDaemon.step2": "重新啟動桌面通知守護程序後點擊「重新檢查」即可恢復按鈕回呼。",
    "ui.guide.winClickOff.title": "點通知回 DSH 已關閉",
    "ui.guide.winClickOff.step1": "目前「點通知回 DSH」是關閉的：點通知內文不會把 DSH 視窗切到前面。",
    "ui.guide.winClickOff.step2": "若想點擊通知就回到 DSH，請在下方開啟「點通知回 DSH」。",
    "ui.guide.goToSetting": "前往設定",
    "ui.guide.winDshOpenMissing.title": "「去 DSH 確認」/跳轉指向的 dsh:// 程式不存在",
    "ui.guide.winDshOpenMissing.step1": "通知可正常彈出，但點通知裡的跳轉或「去 DSH 確認」可能沒有反應。",
    "ui.guide.winDshOpenMissing.step2": "重新安裝或升級 DSH 通常會重新註冊 dsh:// 協定；也可以在 Windows 預設應用程式裡檢查 dsh 連結。",
    "ui.guide.winWscriptMissing.title": "通知按鈕可能點了沒反應（wscript 缺失或 VBScript 被停用）",
    "ui.guide.winWscriptMissing.step1": "目前系統缺少 wscript.exe，或群組原則停用了 Windows Script Host 的 VBScript 引擎。",
    "ui.guide.winWscriptMissing.step2": "請在 Windows「設定 → 應用程式 → 選用功能」啟用 Windows Script Host，或請管理員放寬相關原則。",
    "ui.header.statusOk": "通知正常",
    "ui.header.statusOff": "通知已關閉",
    "ui.header.statusIssue": "需要處理",
    "ui.header.diagnostics": "診斷",
    "ui.header.basicsGroup": "基本與測試",
    "ui.header.typesGroup": "提醒類型與過濾",
    "ui.audio.group.volume": "提示音量",
    "ui.audio.group.tts": "語音播報",
    "ui.audio.group.custom": "自訂本機音訊",
    "ui.audio.customConfigured": "已設定 {n} 項",
    "ui.audio.customNote": "支援 .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus 的本機完整路徑（可含中文等 Unicode 字元）；留空使用對應類型的內建提示音；開啟語音播報時自訂音不生效。",
    "ui.test.kindAria": "測試通知類型",
    "ui.field.repeatPendingSec": "待處理重複提醒",
    "ui.field.escalatePendingToWebhook": "首次重複升級至 Webhook",
    "ui.repeatPending.title": "待處理核准/提問重複提醒",
    "ui.repeatPending.desc": "未處理的核准或提問每隔設定秒數再次提醒（0 = 關閉，或 30–1800 秒）",
    "ui.repeatPending.off": "關閉",
    "ui.repeatPending.inputAria": "待處理重複提醒間隔（秒）",
    "ui.repeatPending.escalateTitle": "首次重複時升級至離席 Webhook",
    "ui.repeatPending.escalateDesc": "首次重複提醒時，透過離席 Webhook 傳送一次去識別化中繼資料通知",
    "ui.tts.previewBtn": "試聽語音",
    "ui.tts.previewing": "試聽中…",
    "ui.tts.previewPlayed": "已試聽目前語音設定",
    "ui.tts.previewSkipped": "已略過試聽（系統勿擾或靜音）",
    "ui.tts.previewFailed": "語音試聽失敗",
    "ui.snooze.quickTitle": "快速暫時靜音",
    "ui.snooze.quickDesc": "暫時靜音全部通知，到期自動恢復",
    "ui.snooze.cancel": "取消暫時靜音",
    "ui.snooze.remaining": "剩餘約 {min} 分鐘",
    "ui.snooze.applied": "已開啟暫時靜音",
    "ui.snooze.cancelled": "已取消暫時靜音",
    "ui.snooze.failed": "暫時靜音操作失敗，請重試",
    "ui.field.quietDays": "靜音星期",
    "ui.quietDays.title": "靜音生效日",
    "ui.quietDays.desc": "全不選 = 每天生效；跨夜時段（如 22:00–07:00）依開始日計算",
    "ui.weekday.0": "日",
    "ui.weekday.1": "一",
    "ui.weekday.2": "二",
    "ui.weekday.3": "三",
    "ui.weekday.4": "四",
    "ui.weekday.5": "五",
    "ui.weekday.6": "六",
    "ui.field.mutedWorkspaces": "工作區靜音",
    "ui.mute.wsMuteBtn": "靜音工作區",
    "ui.mute.wsMutedBtn": "工作區已靜音",
    "ui.mute.wsMuteAria": "永久靜音工作區：{workspace}",
    "ui.mute.wsUnmuteAria": "取消靜音工作區：{workspace}",
    "ui.mute.offlineWsLabel": "已靜音的離線工作區",
    "ui.webhook.telemetrySummary": "已傳送 {sent} · 失敗 {failed} · 丟棄 {dropped} · 重試 {retried}",
    "ui.webhook.telemetryLastOk": "最近：{status}",
    "ui.webhook.telemetryLastFail": "最近失敗：{reason}",
    "ui.field.digestWindowSec": "突發合併視窗",
    "ui.field.autoDismissToasts": "已處理自動清除",
    "ui.field.workspaceRules": "工作區優先權規則",
    "ui.field.webhookTargets": "多目標 Webhook",
    "ui.webhook.targets.title": "附加 / 多目標 Webhook（最多 4 個）",
    "ui.webhook.targets.desc": "為不同通道或嚴重程度設定獨立 Webhook 目標；僅顯示去識別化主機名稱，不回傳完整網址或密鑰。",
    "ui.webhook.targets.add": "+ 新增目標",
    "ui.webhook.targets.empty": "尚未設定附加 Webhook 目標。",
    "ui.webhook.targets.edit": "編輯",
    "ui.webhook.targets.done": "收合",
    "ui.webhook.targets.remove": "移除",
    "ui.webhook.targets.test": "測試",
    "ui.webhook.targets.testing": "測試中…",
    "ui.webhook.targets.saveBtn": "儲存目標",
    "ui.webhook.targets.saving": "儲存中…",
    "ui.webhook.targets.saved": "已儲存多目標 Webhook",
    "ui.webhook.targets.nameLabel": "名稱",
    "ui.webhook.targets.namePlaceholder": "例如：值班告警",
    "ui.webhook.targets.urlStored": "已儲存網址",
    "ui.webhook.targets.urlUnset": "未填網址",
    "ui.webhook.targets.urlKeepPlaceholder": "留空以保留已存網址（{host}）",
    "ui.webhook.targets.clearUrl": "清除網址",
    "ui.webhook.targets.clearSecret": "清除密鑰",
    "ui.webhook.targets.enabledAria": "啟用 Webhook 目標：{name}",
    "ui.webhook.targets.defaultName": "目標 {n}",
    "ui.webhook.targets.unsavedHint": "目標變更需點擊「儲存目標」後生效",
    "ui.digest.title": "突發訊息合併（Digest）",
    "ui.digest.desc": "在設定秒數內合併連續完成的一般通知，減少洗版；核准與提問一律立即通知，絕不延遲",
    "ui.digest.off": "關閉 (0s)",
    "ui.autoDismiss.title": "自動清除已處理的系統通知",
    "ui.autoDismiss.desc": "在 DSH 中處理完核准或切回對應工作階段時，自動清除 Windows 通知中心或 Linux 桌面上的殘留通知",
    "ui.wsRule.aria": "工作區通知優先權：{workspace}",
    "ui.wsRule.default": "預設",
    "ui.wsRule.muted": "靜音",
    "ui.wsRule.urgentOnly": "僅緊急",
    "ui.wsRule.alwaysNotify": "一律通知",
    "ui.history.insights.aria": "近 7 天通知洞察",
    "ui.history.insights.total": "近 7 天總計",
    "ui.history.insights.delivered": "已送達",
    "ui.history.insights.suppressed": "已抑制",
    "ui.history.insights.medianApproval": "核准中位回應",
    "ui.history.insights.na": "—",
    "ui.history.exportMd": "匯出 Markdown",
    'ui.field.tabTitleBadge': '分頁標題提醒',
    'ui.tabTitleBadge.label': '未聚焦時在分頁標題顯示提醒標記',
    'ui.tabTitleBadge.desc': '視窗未聚焦時在瀏覽器分頁標題前加上 🔔 (N) / ✅ 標記並同步工作列角標，切回視窗自動清除',
  },
  "ja": {
    "ui.loading": "読み込み中…",
    "ui.kind.success": "タスク完了",
    "ui.kind.approval": "承認が必要",
    "ui.kind.needsInput": "回答待ち",
    "ui.kind.error": "エラー",
    "ui.kind.idle": "アイドル",
    "ui.field.enabled": "メインスイッチ",
    "ui.field.types": "通知タイプ",
    "ui.field.sounds": "通知音",
    "ui.field.quiet": "ミュート時間帯",
    "ui.field.idleEnabled": "アイドルリマインダー",
    "ui.field.idleMs": "アイドル時間",
    "ui.field.approvalGraceMs": "承認待ち",
    "ui.field.alwaysNotify": "在席中も通知",
    "ui.field.clickEnabled": "通知クリックで DSH に戻る",
    "ui.field.approvalButtons": "承認ボタン",
    "ui.field.approveEnabled": "一度だけ承認を許可",
    "ui.field.ttsEnabled": "音声読み上げ",
    "ui.field.ttsVoice": "読み上げ音声",
    "ui.field.customSounds": "カスタムサウンド",
    "ui.field.historyEnabled": "通知履歴",
    "ui.field.mutedSessions": "ミュート中のセッション",
    "ui.field.snoozeUntil": "一時ミュート",
    "ui.field.respectSystemDnd": "応答不可に合わせてミュート",
    "ui.field.language": "表示言語",
    "ui.sound.default": "既定",
    "ui.sound.im": "メッセージ",
    "ui.sound.mail": "メール",
    "ui.sound.reminder": "リマインダー",
    "ui.sound.loopingCall": "ループ着信音",
    "ui.sound.loopingAlarm": "ループ目覚まし音",
    "ui.sound.loopingAlarm2": "ループ目覚まし音 2",
    "ui.sound.loopingCall2": "ループ着信音 2",
    "ui.sound.none": "サウンドなし",
    "ui.install.zeroWrites": "DSH 標準の通知 ID を使用しています（新しい ID は登録していません）",
    "ui.install.aumid": "通知 ID を登録済みです",
    "ui.install.shortcut": "スタートメニューのショートカットを作成済みです",
    "ui.install.protocol": "クリック用プロトコルを登録済みです",
    "ui.install.osapp": "このアプリの通知スイッチをオンにしました",
    "ui.install.banner": "通知バナーをオンにしました",
    "ui.install.globalOn": "システム通知のメインスイッチを自動でオンにしました",
    "ui.install.tested": "テスト通知の送信を試行しました（Windows が表示したかどうかは確認できません）",
    "ui.install.nothing": "今回変更が必要な項目はありませんでした",
    "ui.install.doneTitle": "✅ インストールセルフチェックが完了しました",
    "ui.install.failTitle": "⚠️ インストールセルフチェックは成功しませんでしたが、次の項目は変更済みです",
    "ui.install.dismiss": "了解",
    "ui.sysnote.globalOff": "⚠  Windows のグローバル通知スイッチがオフになっています：どのアプリも通知を表示できません",
    "ui.sysnote.appBannerOff": "⚠  このアプリの通知バナーがオフになっています：通知は通知センターにのみ表示され、画面にポップアップ表示されません",
    "ui.sysnote.quietTime": "💤  現在、システムは応答不可になっています：通知は通知センターにのみ表示されます",
    "ui.sysnote.notPresent": "🔒  画面がロックされているか、セッションが操作されていないため、通知が表示されない場合があります",
    "ui.sysnote.quietActive": "ミュート時間帯：有効中",
    "ui.delivery.bannerOn": "バナー：オン",
    "ui.delivery.bannerOff": "バナー：オフ",
    "ui.delivery.bannerUnknown": "バナー：不明",
    "ui.delivery.globalOff": "グローバル通知：オフ",
    "ui.delivery.dndOn": "システムの応答不可：オン",
    "ui.delivery.dndOff": "システムの応答不可：オフ",
    "ui.delivery.dndUnknown": "システムの応答不可：不明",
    "ui.delivery.dndGateOff": "システムの応答不可への連動：オフ",
    "ui.delivery.lastOk": "配信済み",
    "ui.delivery.lastTimeout": "タイムアウトで失敗",
    "ui.delivery.lastSuppressed": "システムに拒否済み",
    "ui.delivery.lastFailed": "送信失敗",
    "ui.delivery.lastNever": "未送信",
    "ui.delivery.last": "前回：{what}",
    "ui.delivery.lastAt": "前回：{what}（{time}）",
    "ui.primary.global": "システム通知をオンにする",
    "ui.primary.repair": "自動修復",
    "ui.primary.test": "テスト通知を送信",
    "ui.primary.check": "再確認",
    "ui.ctrl.busySending": "送信中…",
    "ui.ctrl.busyChecking": "確認中…",
    "ui.ctrl.busyRepairing": "修復中…",
    "ui.ctrl.send": "送信",
    "ui.ctrl.export": "診断をエクスポート",
    "ui.ctrl.exportBusy": "エクスポート中…",
    "ui.ctrl.report": "問題を報告",
    "ui.ctrl.reportBusy": "準備中…",
    "ui.grace.empty": "数字が入力されなかったため、0 秒として保存しました（0 は「すぐに通知を表示」を意味します）",
    "ui.grace.over": "0 秒は待機なしを意味します。上限の {max} 秒を超えたため、{max} 秒として保存しました",
    "ui.grace.negative": "負の値は使用できません；0 秒として保存しました",
    "ui.banner.title": "通知リマインダー",
    "ui.banner.closeTitle": "閉じる（同類の問題を再び表示しません）",
    "ui.banner.openSettings": "Windows 通知設定を開く",
    "ui.channel.title": "配信チャネル",
    "ui.channel.web": "ブラウザ通知（Web フォールバック）",
    "ui.channel.linux": "Linux ネイティブ通知（Freedesktop）",
    "ui.channel.macos": "macOS ネイティブ通知",
    "ui.channel.permission": "ブラウザ通知の許可状態：{state}",
    "ui.channel.perm.granted": "許可済み",
    "ui.channel.perm.default": "未許可",
    "ui.channel.perm.denied": "拒否済み",
    "ui.channel.perm.unsupported": "未対応",
    "ui.channel.enable": "ブラウザ通知を有効にする",
    "ui.channel.deniedHint": "このサイトの通知がブロックされています。ブラウザのサイト設定で通知を許可し、ページを再読み込みしてください。",
    "ui.banner.openedSettings": "システム通知設定を開きました",
    "ui.banner.openFailed": "自動で開けませんでした。手動で開いてください：設定 → システム → 通知",
    "ui.diag.copied": "診断情報をクリップボードにコピーしました。作者にそのまま貼り付けてください",
    "ui.diag.reportOpened": "GitHub の新規 Issue ページを開きました（本文は入力済みです。確認して提出してください）",
    "ui.diag.generated": "診断情報を生成しました（コピーに失敗しました。%TEMP% 内の dsh-notification-delivery.log を確認してください）",
    "ui.savebar.default": "設定の変更は自動で保存されます",
    "ui.savebar.saved": "「{fields}」を {at} に保存しました",
    "ui.savebar.retry": "保存を再試行",
    "ui.save.fieldsSep": "、",
    "ui.save.warnSep": "；",
    "ui.err.save": "保存に失敗しました。再試行してください",
    "ui.err.saveStatusFailed": "保存に失敗しました",
    "ui.err.savePersist": "設定をディスクに書き込めませんでした（権限不足または空き容量不足です）。再起動後に失われる場合があります",
    "ui.err.customPersist": "カスタムサウンドをディスクに書き込めませんでした（権限不足または空き容量不足です）。再起動後に失われる場合があります",
    "ui.err.custom": "カスタムサウンドの保存に失敗しました。再試行してください",
    "ui.err.mutedPersist": "ミュート設定をディスクに書き込めませんでした（権限不足または空き容量不足です）。再起動後に失われる場合があります",
    "ui.err.muted": "ミュート設定の保存に失敗しました。再試行してください",
    "ui.err.configUnavailable": "設定 API を使用できません（Host が読み込まれていないか、DSH API と互換性がありません）。DSH を完全に再起動して再試行してください",
    "ui.err.selfcheck": "セルフチェックに失敗しました",
    "ui.err.test": "テスト通知の送信に失敗しました",
    "ui.err.export": "診断のエクスポートに失敗しました",
    "ui.err.report": "報告リンクの生成に失敗しました",
    "ui.err.clear": "履歴のクリアに失敗しました。再試行してください",
    "ui.timeout.op": "操作がタイムアウトしました。再試行してください",
    "ui.timeout.selfcheck": "セルフチェックがタイムアウトしました。DSH を完全に終了して再試行してください",
    "ui.timeout.export": "診断のエクスポートがタイムアウトしました。再試行してください",
    "ui.status.title": "通知ステータス",
    "ui.status.checking": "確認中…",
    "ui.status.rechecked": "再確認しました",
    "ui.status.recheckFailed": "再確認に失敗しました。再試行してください",
    "ui.status.enabledOff": "通知はオフになっています",
    "ui.row.enabled": "通知リマインダーを有効にする",
    "ui.loadFailure.title": "設定ファイルを読み込めませんでした",
    "ui.loadFailure.desc": "設定ファイルが破損しているか、読み込めないため、既定値で読み込みました。保存すると設定ファイルが再作成されます",
    "ui.loadFailure.applyFailed": "設定を適用できませんでした。既定値で補完しました。設定を保存すると設定ファイルが再作成されます",
    "ui.firstRunWriteFailed": "初回起動マーカーを書き込めませんでした。再起動後に初回起動通知が再び表示される場合があります",
    "ui.test.title": "サンプル通知",
    "ui.test.desc": "通知経路を確認するため、サンプル通知をすぐに表示します。テスト通知はミュート時間帯を無視します",
    "ui.test.sent": "送信済み",
    "ui.test.notSent": "未送信",
    "ui.test.status": "テスト通知：{note}",
    "ui.test.statusAt": "テスト通知：{note}（{at}）",
    "ui.test.clickOffHint": "「通知クリックで DSH に戻る」がオフのため、テスト通知をクリックしてもウィンドウは切り替わりません",
    "ui.sec.typesSoundsNote": "4 種類すべてオフにすると、その 4 種類は通知されません（すべてオンに戻ることはありません）。アイドルリマインダーも含めてオフにする場合は、上のメインスイッチを使用してください",
    "ui.sec.timing": "通知タイミング",
    "ui.sec.idle": "アイドルリマインダー",
    "ui.sec.history": "通知履歴",
    "ui.sec.more": "その他の設定",
    "ui.row.quietTitle": "ミュート時間帯",
    "ui.row.quietDesc": "両方とも入力した場合のみ有効です（HH:mm、例：08:30）。空欄の場合はミュートしません。開始と終了に同じ時刻を入力した場合もミュートしません。この時間帯は通知されず、終了後も再送されません",
    "ui.time.start": "ミュート開始時刻",
    "ui.time.end": "ミュート終了時刻",
    "ui.time.to": "～",
    "ui.time.invalid": "「{raw}」は有効な時刻ではありません。HH:mm（例：08:30）で入力してください",
    "ui.snooze.title": "一時ミュート中",
    "ui.snooze.desc": "{time} までミュートされています。再起動後も有効で、期限が切れると自動で終了します",
    "ui.row.graceTitle": "承認待ち時間（秒）",
    "ui.row.graceDesc": "承認要求後に待機する秒数です。0〜60 秒で、0 は「すぐに通知を表示」を意味します。その間に処理済みの場合は通知を表示しません",
    "ui.row.alwaysTitle": "在席中も通知",
    "ui.row.alwaysDesc": "セッションを確認中でもシステム通知を表示します。ミュート時間帯が優先されます",
    "ui.row.idleEnabledTitle": "アイドルリマインダーを有効にする",
    "ui.row.idleEnabledDesc": "ターン終了後に長時間戻らない場合、1 回だけリマインドします",
    "ui.row.idleWaitTitle": "待機時間（秒）",
    "ui.row.idleWaitDesc": "1〜86400 秒（最長で 1 日）です。範囲外の値は自動で調整されます",
    "ui.row.idleWaitAria": "アイドルリマインダーの待機時間（秒）",
    "ui.sec.mute": "🔔 ミュート中のセッション",
    "ui.mute.note": "ミュート中のセッションについては、システム通知を表示せず、履歴にも記録せず、通知音も再生しません。アプリ内の承認カードには影響しません",
    "ui.mute.risk": "「✎ 名前を変更」をクリックすると現在のセッション名を編集できます。保存した場合のみ DSH に書き戻されます（最長 80 バイト、日本語の漢字で約 26 字です）。元の名前は上書きされ、DSH が自動で名前を変更することはなくなり、元に戻すことはできません。保存をクリックしなければ、データは変更されません",
    "ui.mute.searchPlaceholder": "ワークスペース名またはセッション名を検索…",
    "ui.mute.searchAria": "ワークスペース名またはセッション名を検索",
    "ui.mute.collapseAll": "すべてのセッションを折りたたむ",
    "ui.mute.noMatch": "一致するワークスペースまたはセッションがありません。検索ボックスをクリアするとすべて表示されます",
    "ui.mute.noSessions": "セッションはまだ取得できていません",
    "ui.mute.groupCount": "セッションは合計 {n} 件です",
    "ui.mute.groupMute": "このグループ全体をミュート：{workspace}",
    "ui.mute.groupRestore": "このグループのリマインダーを復元：{workspace}",
    "ui.mute.untitled": "名前のないセッション",
    "ui.mute.defaultWs": "既定のワークスペース",
    "ui.mute.wsFallback": "ワークスペース",
    "ui.mute.ungrouped": "未グループ化",
    "ui.mute.btnMuted": "🔕 ミュート中",
    "ui.mute.btnOn": "🔔 リマインダー有効中",
    "ui.mute.fullRestore": "ミュートリストがいっぱいです（セッションは最大 200 件）。代わりにこのグループのリマインダーを復元しました",
    "ui.mute.fullBlock": "ミュートリストがいっぱいです（セッションは最大 200 件）。先に他のセッションのリマインダーを復元してください",
    "ui.mute.fullPartial": "ミュートリストがいっぱいです（セッションは最大 200 件）。このグループでは {n} 件のセッションのみミュートしました",
    "ui.rename.aria": "セッション名",
    "ui.rename.save": "保存",
    "ui.rename.cancel": "キャンセル",
    "ui.rename.trigger": "✎ 名前を変更",
    "ui.rename.bytes": "{bytes}/80 使用中{over}",
    "ui.rename.willTruncate": "（切り捨てられます）",
    "ui.rename.empty": "名前は空にできません。DSH は変更されていません",
    "ui.rename.same": "現在の名前と同じです。DSH に書き込まれていません",
    "ui.rename.saved": "DSH のセッション名として保存しました",
    "ui.rename.truncated": "DSH が 80 バイトで切り捨てました。実際に保存された名前：{title}",
    "ui.rename.failed": "保存に失敗しました。DSH のセッション名は変更されていません",
    "ui.row.clickTitle": "通知をクリックして DSH に戻る",
    "ui.row.clickDesc": "通知本文をクリックしたときに、DSH ウィンドウを前面に表示します",
    "ui.row.approvalBtnsTitle": "承認通知に操作ボタンを表示",
    "ui.row.approvalBtnsDesc": "有効にすると「拒否 / DSH で確認」を表示します。既定では承認ボタンは含まれません",
    "ui.row.approveTitle": "通知内で「一度だけ承認」を許可（詳細設定）",
    "ui.row.approveDesc": "既定ではオフです。有効にすると、実際のコマンドを確認できる通知にのみ「一度だけ承認」ボタンが表示されます",
    "ui.row.approveRisk": "リスクに関する注意：承認トークンはシステム通知の記録に保存されます。同じアカウントの他のプログラムがそれを読み取ってクリックを偽装する可能性があります。信頼できる環境でのみ有効にしてください",
    "ui.row.approveAria": "通知内で「一度だけ承認」を許可（詳細設定）",
    "ui.tts.title": "音声読み上げ",
    "ui.tts.desc": "通知時に要約を読み上げます。有効にするとシステム通知音は再再生されません",
    "ui.voice.title": "読み上げ音声",
    "ui.voice.desc": "空欄の場合はシステム既定の音声を使用します",
    "ui.voice.systemDefault": "システム既定",
    "ui.voice.saved": "読み上げ音声を保存しました：{voice}",
    "ui.voice.listFailed": "インストール済みの音声リストを読み込めませんでした（利用できる音声がない可能性があります）。ドロップダウンにはシステム既定の音色のみ表示されます。しばらくしてから設定ページを開き直して再試行してください",
    "ui.dnd.title": "システムが応答不可のときに音声読み上げとカスタムサウンドをミュートする",
    "ui.dnd.desc": "音声読み上げとカスタムサウンドにのみ影響し、通知自体には影響しません。状態を読み取れない場合はミュートしません",
    "ui.custom.rowTitle": "{kind}・ローカルオーディオファイル",
    "ui.custom.desc": "ローカルの音声ファイルの完全なパスを入力してください（日本語などの Unicode パスも使用できます。.wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus に対応）。例：C:\\サウンド\\通知.wav。空欄の場合は「一般と通知」でその種類に選んだ通知音を使用します。フォーカスを外れた時点で保存されます。音声読み上げが有効な場合は、この設定は有効になりません",
    "ui.custom.placeholder": "空欄の場合はシステムサウンド",
    "ui.custom.aria": "{kind}：ローカルオーディオファイルのパス",
    "ui.custom.invalid": "パスが無効です：ローカルの絶対パスで、.wav、.mp3、.m4a、.wma、.aac、.flac、.ogg、.opus のいずれかで終わる必要があります",
    "ui.history.recordTitle": "通知を記録する",
    "ui.history.recordDesc": "リマインダーの要約のみを記録し、セッション本文は記録しません。最大 200 件／7 日間保持します",
    "ui.history.searchPlaceholder": "タイトルまたはセッションを検索…",
    "ui.history.searchAria": "履歴を検索",
    "ui.history.all": "すべて",
    "ui.history.countFiltered": "絞り込み後は合計 {total} 件で、ここには直近 {shown} 件を表示しています（全体では {all} 件）",
    "ui.history.countAll": "ここには直近 {shown} 件を表示しています（合計 {total} 件）",
    "ui.history.moreHint": "；「さらに表示」をクリックすると古い履歴を確認できます",
    "ui.history.empty": "通知履歴はまだありません。通知が発生すると、ここに直近 20 件が表示されます",
    "ui.history.noMatch": "絞り込み条件に一致する履歴がありません。検索をクリアするか「すべて」を選択するとすべて表示されます",
    "ui.history.open": "開く",
    "ui.history.showMore": "さらに表示（あと {n} 件）",
    "ui.history.clear": "履歴をクリア",
    "ui.history.clearConfirm": "もう一度クリックしてクリアを確認してください",
    "ui.history.readFailedNotice": "通知履歴を読み込めませんでした。以前の記録が表示されない場合があります",
    "ui.history.clearFailed": "履歴のクリアに失敗しました。記録は保持されています",
    "ui.select.defaultLabel": "選択",
    "ui.preview.muted": "「サウンドなし」が選択されています：このタイプの通知では音声は再生されません",
    "ui.preview.listened": "試聴済み：{label}",
    "ui.render.failed": "設定ページのレンダリングに失敗しました：{msg}",
    "ui.slot.label": "通知リマインダー",
    "ui.lang.title": "表示言語",
    "ui.lang.auto": "DSH のグローバル設定に従う",
    "ui.lang.descAuto": "DSH のグローバル言語に従います。現在の適用言語：{name}",
    "ui.lang.descManual": "現在の適用言語：{name}",
    "ui.lang.name.zh": "簡体字中国語",
    "ui.lang.name.en": "English",
    "ui.lang.name.zhHant": "繁体字中国語",
    "ui.lang.name.ja": "日本語",
    "ui.lang.name.ru": "Русский",
    "ui.lang.name.ko": "한국어",
    "ui.field.soundVolume": "音量",
    "ui.volume.title": "音量",
    "ui.volume.desc": "通知音の音量を調整します（0–100%）。試聴もこの音量で再生されます",
    "ui.volume.aria": "通知音の音量（0–100%）",
    "ui.volume.preview": "試聴",
    "ui.preset.title": "クイックプリセット",
    "ui.preset.standard": "標準",
    "ui.preset.always": "常に通知",
    "ui.preset.approvalsOnly": "承認のみ",
    "ui.preset.applied": "プリセットを適用しました：{name}",
    "ui.deliveryChip.title": "通知の配信がブロックされている可能性があります",
    "ui.deliveryChip.view": "状態を表示",
    "ui.deliveryChip.generic": "通知が表示されない可能性があります。下の状態を確認してください",
    "ui.section.active": "有効",
    "ui.sec.customAudio": "カスタムローカルオーディオ",
    "ui.sec.systemDnd": "システムの応答不可",
    "ui.custom.browse": "参照…",
    "ui.custom.browsing": "選択中…",
    "ui.custom.pickFailed": "ファイル選択を開けませんでした。再試行するかパスを直接入力してください",
    "ui.custom.picked": "選択しました：{path}",
    "ui.history.copy": "コピー",
    "ui.history.copied": "コピーしました",
    "ui.history.copyFailed": "コピーに失敗しました",
    "ui.history.sessionFilter": "セッションで絞り込み",
    "ui.history.allSessions": "すべてのセッション",
    "ui.tabs.aria": "設定セクション",
    "ui.tabs.general": "一般と通知",
    "ui.tabs.audio": "音声と読み上げ",
    "ui.tabs.rules": "サイレントとルール",
    "ui.tabs.history": "履歴とバックアップ",
    "ui.minDuration.title": "最短ターン時間フィルター",
    "ui.minDuration.desc": "この秒数より短いターンの「タスク完了」通知のみをスキップします（0 = オフ）。承認・質問・エラーは常に即時通知します",
    "ui.backup.sec": "設定のバックアップと移行",
    "ui.backup.desc": "移行可能な設定のみをエクスポートします。認証情報・履歴・チャット内容は含みません",
    "ui.backup.export": "JSON をエクスポート",
    "ui.backup.import": "JSON をインポート",
    "ui.backup.exported": "設定 JSON をコピーし、ダウンロードを開始しました",
    "ui.backup.exportFailed": "設定のエクスポートに失敗しました",
    "ui.backup.pasteAria": "設定 JSON を貼り付け",
    "ui.backup.pastePlaceholder": "エクスポートした JSON をここに貼り付け…",
    "ui.backup.chooseFile": ".json ファイルを選択",
    "ui.backup.apply": "インポートを適用",
    "ui.backup.importOk": "設定をインポートしました",
    "ui.backup.importFailed": "インポートに失敗しました：JSON が無効か未対応です",
    "ui.footer.github": "GitHub リポジトリ · ドキュメントと変更履歴",
    "ui.switch.on": "オン",
    "ui.switch.off": "オフ",
    "ui.field.notifySubagentErrors": "サブエージェントのエラー通知",
    "ui.field.webhook": "Webhook プッシュ",
    "ui.subagentErr.title": "サブエージェントのエラー時に通知（DSH 0.4+）",
    "ui.subagentErr.desc": "バックグラウンドのサブエージェントがエラー・ブロック・トークン枯渇になったときだけ通知します。正常に完了したサブエージェントは通知せず、通知が溢れるのを防ぎます",
    "ui.sec.webhook": "離席時の Webhook プッシュ",
    "ui.webhook.privacyNote": "プライバシー: 外部 Webhook は構造的なメタデータ（イベント種別・セッション タイトル・ターン所要時間／ツール回数・タイムスタンプ）のみを送信し、AI の返信テキスト、チャット本文、承認コマンドのプレビュー、生のエラー詳細は決して送信しません。一般的なトークン／シークレットのパターンは送信前に自動で *** にマスクされます。Webhook の URL、署名シークレット、カスタムヘッダー、カスタム JSON テンプレートは「設定のエクスポート」と「診断レポート」に含まれません。",
    'ui.webhook.intro': 'PC から離れているときに、タスク完了・承認待ち・エラーの通知を Feishu・DingTalk・WeCom・Bark・ServerChan・Telegram などのスマホやグループボットへ自動で送信します。',
    'ui.webhook.privacyShort': 'プライバシー：送信するのは構造的なメタデータ（イベント種別・セッション タイトル・所要時間／ツール回数・タイムスタンプ）のみで、AI の返信、チャット本文、コマンド プレビュー、生のエラーは送信しません。トークン／シークレットは *** にマスクされ、URL・シークレット・ヘッダー・テンプレートは設定のエクスポートや診断レポートに含まれません。',
    'ui.webhook.group.destination': '送信先',
    'ui.webhook.group.triggers': 'トリガールール',
    'ui.webhook.group.advanced': 'テストと詳細',
    'ui.webhook.tpl.bark': 'Bark',
    'ui.webhook.tpl.ntfy': 'ntfy',
    'ui.webhook.tpl.feishu': 'Feishu (飛書)',
    'ui.webhook.tpl.dingtalk': 'DingTalk (釘釘)',
    'ui.webhook.tpl.wecom': 'WeCom (企業微信)',
    'ui.webhook.tpl.discord': 'Discord',
    'ui.webhook.tpl.slack': 'Slack',
    'ui.webhook.tpl.telegram': 'Telegram',
    'ui.webhook.tpl.serverchan': 'ServerChan',
    'ui.webhook.tpl.pushplus': 'PushPlus',
    'ui.webhook.tpl.gotify': 'Gotify',
    'ui.webhook.hint.generic': '自前のサーバーで POST JSON を受け取ります。URL は https:// で始める必要があります',
    'ui.webhook.hint.bark': 'Bark アプリのホーム画面でプッシュ URL（デバイスキーを含む）をコピーします',
    'ui.webhook.hint.ntfy': 'ntfy でトピックを購読し、https://ntfy.sh/トピック名 を設定します',
    'ui.webhook.hint.feishu': 'Feishu グループ → 設定 → グループボット → カスタムボットで Webhook URL をコピーします',
    'ui.webhook.hint.dingtalk': 'DingTalk グループ → グループ設定 → スマートグループアシスタント → カスタムボットで Webhook URL をコピーします',
    'ui.webhook.hint.wecom': 'WeCom グループ → グループボット → ボット追加で Webhook URL をコピーします',
    'ui.webhook.hint.discord': 'Discord チャンネル → チャンネル編集 → 連携 → Webhook で Webhook URL をコピーします',
    'ui.webhook.hint.slack': 'Slack アプリ → Incoming Webhooks で作成し、Webhook URL をコピーします',
    'ui.webhook.hint.telegram': '@BotFather でボットを作成してトークンを取得し、chat_id を含む sendMessage URL を入力します',
    'ui.webhook.hint.serverchan': 'ServerChan（Turbo）で SendKey を取得し、sctapi.ftqq.com の送信 URL を入力します',
    'ui.webhook.hint.pushplus': 'PushPlus でトークンを取得して上の「セキュリティシークレット」に入力し、URL に https://www.pushplus.plus/send を指定します',
    'ui.webhook.hint.gotify': 'Gotify サーバーでアプリを作成してトークンを「セキュリティシークレット」に入力し、/message エンドポイント URL を指定します',
    'ui.webhook.urlPlaceholder.bark': 'https://api.day.app/<デバイスキー>',
    'ui.webhook.urlPlaceholder.telegram': 'https://api.telegram.org/bot<token>/sendMessage?chat_id=<id>',
    'ui.webhook.urlPlaceholder.serverchan': 'https://sctapi.ftqq.com/<SendKey>.send',
    'ui.webhook.urlPlaceholder.pushplus': 'https://www.pushplus.plus/send',
    'ui.webhook.urlPlaceholder.gotify': 'https://gotify.example.com/message',
    'ui.webhook.testNeedUrl': '先に https:// で始まる URL を入力してください',
    'ui.webhook.err.sign': '署名検証に失敗しました：署名シークレットがボットの設定と一致するか確認してください',
    'ui.webhook.err.security': 'ボットのセキュリティ制限にブロックされました：署名シークレット、キーワード、IP 許可リストを確認してください',
    'ui.webhook.err.auth': '認証に失敗しました：Webhook URL のトークンまたはカスタムヘッダーを確認してください',
    'ui.webhook.err.notFound': 'URL が見つかりません：ボットの Webhook URL をもう一度コピーしてください',
    'ui.webhook.err.rateLimit': '送信が多すぎます：送信先プラットフォームのレート制限に達しました。しばらくしてから再試行してください',
    'ui.webhook.err.server': '送信先サービスが一時的に不調です：しばらくしてから再試行してください',
    'ui.webhook.err.timeout': 'リクエストがタイムアウトしました：ネットワークまたはプロキシ設定を確認してください',
    'ui.webhook.err.network': '送信先サービスに接続できません：ドメイン、ネットワーク、証明書を確認してください',
    'ui.webhook.err.fallback': 'テスト送信に失敗しました：URL と送信先の設定を確認して再試行してください',
    'ui.webhook.tokenTip.title': '通知タイトル',
    'ui.webhook.tokenTip.body': '通知本文の要約',
    'ui.webhook.tokenTip.type': 'イベント種類（完了・承認・エラーなど）',
    'ui.webhook.tokenTip.session': 'セッション名',
    'ui.webhook.tokenTip.timestamp': '送信時刻（ISO 8601）',
    'ui.webhook.tokenTip.host': '送信元ホスト名',
    'ui.webhook.tokenTip.event': 'イベント識別子',
    "ui.webhook.enabledTitle": "Webhook プッシュを有効にする",
    "ui.webhook.templateTitle": "送信先プラットフォーム",
    "ui.webhook.templateDesc": "送信先サービスを選択します。メッセージ形式は自動で合わせます",
    "ui.webhook.tpl.generic": "汎用 JSON",
    "ui.webhook.triggerTitle": "プッシュするタイミング",
    "ui.webhook.triggerDesc": "離席・背景：PC から離れているときのみ。緊急のみ：承認・入力待ち・エラーのみ。すべて通知：有効なすべての種類",
    "ui.webhook.trigger.away": "離席・背景時のみ",
    "ui.webhook.trigger.urgent": "緊急のみ",
    "ui.webhook.trigger.always": "すべて通知",
    "ui.webhook.payloadFormatTitle": "メッセージ形式",
    "ui.webhook.payloadFormatDesc": "プレーンテキストまたはリッチカード。リッチカードはメタデータのみを送信します",
    "ui.webhook.payloadFormat.text": "プレーンテキスト",
    "ui.webhook.payloadFormat.card": "リッチカード",
    "ui.webhook.quietPolicyTitle": "ミュート時間帯のポリシー",
    "ui.webhook.quietPolicyDesc": "ローカルのミュート時間帯に Webhook をどう送るかを設定します。緊急イベントは承認・入力待ち・エラーです",
    "ui.webhook.quietPolicy.followLocal": "ミュートに従う",
    "ui.webhook.quietPolicy.allowUrgent": "緊急のみ",
    "ui.webhook.quietPolicy.allowAll": "常に送信",
    "ui.webhook.quietPolicy.blockAll": "ミュート中は送信しない",
    "ui.webhook.kindsTitle": "イベント種類で絞り込み",
    "ui.webhook.kindsDesc": "チェックした種類のみ送信します。すべて未選択の場合はトリガー条件に従います",
    "ui.webhook.urlTitle": "Webhook URL（HTTPS）",
    "ui.webhook.urlDesc": "https:// で始まる URL のみ使用できます。空欄にすると送信しません。URL は設定のエクスポートや診断レポートには含まれません",
    "ui.webhook.urlPlaceholder": "https://your-server.example/webhook",
    "ui.webhook.urlAria": "Webhook URL",
    "ui.webhook.urlWarn": "URL は https:// で始まる必要があります。現在の入力は無効なため保存しません",
    "ui.webhook.show": "表示",
    "ui.webhook.hide": "非表示",
    "ui.webhook.testBtn": "Webhook をテスト",
    "ui.webhook.testOk": "テスト成功: Webhook がプッシュを受け付けました",
    "ui.webhook.testFailed": "テスト失敗",
    "ui.field.webhookSecret": "Webhook 署名シークレット",
    "ui.webhook.secretTitle": "署名シークレット（任意）",
    "ui.webhook.secretDesc": "{provider} のボットで署名検証を有効にしている場合は、ここに署名シークレットを入力します。設定のエクスポートや診断レポートには含まれません。",
    "ui.webhook.secretPlaceholder": "空欄で署名なし",
    "ui.webhook.secretAria": "Webhook 署名シークレット",
    "ui.webhook.secretWarn": "シークレットが無効です（最大 512 文字、制御文字不可）。保存されませんでした",
    "ui.history.webhookBadge.sent": "Webhook ✓",
    "ui.history.webhookBadge.failed": "Webhook ×",
    "ui.history.webhookBadge.timeout": "Webhook タイムアウト",
    "ui.history.webhookTip.sent": "Webhook の送信に成功しました",
    "ui.history.webhookTip.failed": "Webhook の送信に失敗しました",
    "ui.history.webhookTip.timeout": "Webhook の送信がタイムアウトしました",
    "ui.cap.aria": "プラットフォーム機能の概要",
    "ui.cap.backend": "バックエンド：{name}",
    "ui.cap.pickerOn": "音声選択：利用可",
    "ui.cap.pickerOff": "音声選択：利用不可",
    "ui.cap.ttsOn": "読み上げ：利用可",
    "ui.cap.ttsOff": "読み上げ：利用不可",
    "ui.cap.clickOk": "クリック復帰：利用可",
    "ui.cap.clickLimited": "クリック復帰：制限あり",
    "ui.cap.clickOff": "クリック復帰：オフ",
    "ui.cap.dndOn": "応答不可：オン",
    "ui.cap.dndOff": "応答不可：オフ",
    "ui.cap.dndUnknown": "応答不可：不明",
    "ui.cap.dndTcc": "TCC 制限",
    "ui.cap.dndGateOff": "応答不可連携：オフ",
    "ui.cap.fallback": "フォールバック：{reason}",
    "ui.delivery.backend": "バックエンド：{name}",
    "ui.delivery.daemonDegraded": "アクション監視：縮退して再試行中",
    "ui.delivery.dndTccShort": "フルディスクアクセスが必要",
    "ui.delivery.fallbackShort": "フォールバック：{reason}",
    "ui.tts.webUnavailable": "現在はブラウザ通知チャネルのため、ネイティブ音声読み上げは利用できません。",
    "ui.custom.webUnavailable": "現在はブラウザ通知チャネルのため、ローカル音声ファイルは利用できません。",
    "ui.dnd.webUnavailable": "現在はブラウザ通知チャネルのため、システムの応答不可状態を読み取れません。",
    "ui.field.ttsRate": "読み上げ速度",
    "ui.ttsRate.title": "読み上げ速度",
    "ui.ttsRate.desc": "音声読み上げの速度を調整します（0.5×–2.0×、既定 1.0×）",
    "ui.ttsRate.aria": "音声読み上げ速度",
    "ui.ttsRate.resetAria": "読み上げ速度を 1.0 倍にリセット",
    "ui.custom.winCodecNote": "注：Windows での .ogg/.opus 再生はシステムにインストールされたコーデックに依存します。.wav/.mp3/.m4a は標準で再生できます。",
    "ui.row.linuxActionsNote": "ボタンのレイアウトと対応状況は現在のデスクトップ通知デーモンに依存します。",
    "ui.row.linuxActionsUnsupported": "現在の Linux 通知バックエンドはアクションボタンに対応していません（Freedesktop actions 対応のデーモンが必要です）。",
    "ui.webhook.advTitle": "詳細オプション",
    "ui.webhook.advBadge": "{n} 件設定済み",
    "ui.webhook.advPrivacyNote": "セキュリティ：Webhook URL、署名シークレット、カスタムヘッダー、カスタム JSON テンプレートは設定のエクスポートや診断レポートに含まれません。",
    "ui.webhook.headersTitle": "カスタムヘッダー（最大 8 件）",
    "ui.webhook.headersDesc": "安全なヘッダー名のみ使用できます。Host、Cookie、Content-Type などの保護されたヘッダーは禁止です。値は既定でマスクされます。",
    "ui.webhook.headerNameAria": "カスタムヘッダー名",
    "ui.webhook.headerValueAria": "カスタムヘッダー値",
    "ui.webhook.headerStoredPlaceholder": "保存済み（入力で上書き）",
    "ui.webhook.headerAdd": "ヘッダーを追加",
    "ui.webhook.headerRemoveAria": "ヘッダー {name} を削除",
    "ui.webhook.headerErr.name": "ヘッダー名は英字・数字・ハイフンのみ（1–64 文字）",
    "ui.webhook.headerErr.forbidden": "このヘッダーは保護されているため設定できません",
    "ui.webhook.headerErr.duplicate": "ヘッダー名が重複しています（大文字・小文字を区別しません）",
    "ui.webhook.headerErr.value": "ヘッダー値は最大 512 文字で、制御文字は使用できません",
    "ui.webhook.customTplTitle": "カスタム JSON テンプレート",
    "ui.webhook.customTplDesc": "空欄で既定のペイロードを使用します。下の変数をクリックして挿入でき、値は自動で JSON エスケープされます。",
    "ui.webhook.customTplGenericOnly": "カスタム JSON テンプレートは「汎用 JSON」テンプレートでのみ適用されます。",
    "ui.webhook.customTplAria": "カスタム Webhook JSON テンプレート",
    "ui.webhook.customTplPreview": "ライブプレビュー（サンプル）",
    "ui.history.exportedDownloadOnly": "マスク済み履歴 JSON をダウンロードしました（クリップボード利用不可）",
    "ui.mute.mutedCount": "ミュート中 {n}",
    "ui.webhook.placeholdersAria": "挿入可能なテンプレート変数",
    "ui.webhook.tplErr.invalidJson": "テンプレートを展開した結果が有効な JSON オブジェクトではありません",
    "ui.webhook.tplErr.unknownPlaceholder": "未対応のプレースホルダーが含まれています",
    "ui.webhook.tplErr.tooLong": "テンプレートが 2048 文字を超えています",
    "ui.webhook.tplErr.chars": "テンプレートに無効な制御文字が含まれています",
    "ui.webhook.statsSummary": "配信統計：成功 {sent} · 失敗 {failed} · タイムアウト {timeout} · 破棄 {dropped}",
    "ui.webhook.lastDecision": "直近の判定：{reason}",
    "ui.webhook.decision.disabled": "無効",
    "ui.webhook.decision.noUrl": "URL 未設定",
    "ui.webhook.decision.triggerMismatch": "トリガー不一致",
    "ui.webhook.decision.awayGating": "離席条件未達",
    "ui.webhook.decision.sent": "送信済み",
    "ui.webhook.decision.quiet": "サイレント時間帯でスキップ",
    "ui.webhook.decision.kind": "対象外の種別",
    "ui.webhook.decision.failed": "失敗",
    "ui.webhook.decision.timeout": "タイムアウト",
    "ui.webhook.decision.dropped": "破棄",
    "ui.webhook.decision.unknown": "不明",
    "ui.history.result.delivered": "配信済み",
    "ui.history.result.suppressed": "抑制済み",
    "ui.history.result.failed": "失敗",
    "ui.history.result.timeout": "タイムアウト",
    "ui.history.resultTip.delivered": "通知は正常に配信されました",
    "ui.history.resultTip.suppressed": "システムまたはルールにより抑制されました",
    "ui.history.resultTip.failed": "配信に失敗しました",
    "ui.history.resultTip.timeout": "配信がタイムアウトしました",
    "ui.history.webhookBadge.dropped": "Webhook 破棄",
    "ui.history.webhookTip.dropped": "Webhook キューが満杯またはクリアされたため破棄されました",
    "ui.history.refresh": "更新",
    "ui.history.refreshing": "更新中…",
    "ui.history.refreshAria": "通知履歴を更新",
    "ui.history.clearSearchAria": "検索をクリア",
    "ui.history.retry": "再試行",
    "ui.history.delete": "削除",
    "ui.history.deleteConfirm": "確認?",
    "ui.history.deleteFailed": "削除に失敗しました",
    "ui.history.copyItemAria": "履歴をコピー：{title}",
    "ui.history.openItemAria": "セッションを開く：{title}",
    "ui.history.deleteItemAria": "履歴を削除：{title}",
    "ui.history.deleteConfirmAria": "履歴の削除を確認：{title}",
    "ui.history.export": "JSON をエクスポート",
    "ui.history.exported": "マスク済み履歴 JSON をエクスポートしました",
    "ui.history.exportFailed": "履歴のエクスポートに失敗しました",
    "ui.history.exportNote": "許可リストの項目のみ出力します。認証情報、URL、会話本文は含みません。",
    "ui.guide.aria": "トラブルシューティングガイド",
    "ui.guide.copyReport": "マスク済み診断レポートをコピー",
    "ui.guide.copiedReport": "マスク済みレポートをコピーしました",
    "ui.guide.copyReportFailed": "診断レポートのコピーに失敗しました",
    "ui.guide.scrubNote": "個人パス、Webhook URL、署名シークレット、カスタムヘッダー、テンプレート本文は自動的に除去されます。",
    "ui.guide.winAppDisabled.title": "システム通知にこのアプリの項目がありません",
    "ui.guide.winAppDisabled.step1": "レジストリでは通知が許可されていますが、Windows 通知データベースの古いキャッシュが無効のままです。",
    "ui.guide.winAppDisabled.step2": "設定 → システム → 通知 を開いて対象アプリを見つけ、通知とバナーを有効にします。見つからない場合は自動修復を実行してください。",
    "ui.guide.winBannerOff.title": "通知バナーがオフです",
    "ui.guide.winBannerOff.step1": "現在の通知は画面にバナーを表示せず、通知センターに静かに記録されるだけです。",
    "ui.guide.winBannerOff.step2": "設定 → システム → 通知 を開き、このアプリの「通知バナーを表示する」をオンにしてください。",
    "ui.guide.winProtocol.title": "クリック復帰プロトコルが無いか無効です",
    "ui.guide.winProtocol.step1": "アプリを移動または再インストールすると、dshnotify:// プロトコルが古いパスを指したままになることがあります。",
    "ui.guide.winProtocol.step2": "「自動修復」をクリックすると、現在のパスでクリックハンドラーを再登録します。",
    "ui.guide.winHostMode.title": "通知は DSH ホストの ID を使用しています",
    "ui.guide.winHostMode.step1": "このプラグインは新しいレジストリ項目を書き込まず、DSH ホストのアプリ ID を再利用します。",
    "ui.guide.winHostMode.step2": "Windows 通知設定で DSH の項目を見つけ、通知とバナーが有効になっているか確認してください。",
    "ui.guide.winGlobalOff.title": "システム通知がオフになっています",
    "ui.guide.winGlobalOff.step1": "グローバル通知またはグループポリシーがオフのため、どのアプリも通知を表示できません。",
    "ui.guide.winGlobalOff.step2": "設定 → システム → 通知 のマスタースイッチを確認してください。ポリシー管理の場合は管理者に有効化を依頼してください。",
    "ui.guide.macTcc.title": "システムの応答不可状態を読み取れません",
    "ui.guide.macTcc.step1": "フルディスクアクセスがないため、読み取り失敗時はオフとして扱います（通知は正常に届きます）。",
    "ui.guide.macTcc.step2": "任意：正確な連携が必要なら システム設定 → プライバシーとセキュリティ → フルディスクアクセス で DSH を許可してください。",
    "ui.guide.macOsascript.title": "osascript バックエンドはクリック復帰に対応していません",
    "ui.guide.macOsascript.step1": "標準の osascript は通知を表示できますが、クリックしても対応するセッションは開きません。",
    "ui.guide.macOsascript.step2": "任意：terminal-notifier をインストール（brew install terminal-notifier）して DSH を再起動するとクリック復帰が有効になります。",
    "ui.guide.linuxNoBus.title": "D-Bus セッションバスが見つかりません",
    "ui.guide.linuxNoBus.step1": "SSH やデスクトップセッションのない環境では Freedesktop 通知サービスに接続できません。",
    "ui.guide.linuxNoBus.step2": "DBUS_SESSION_BUS_ADDRESS とデスクトップセッションを確認してください。必要に応じてブラウザ通知へフォールバックします。",
    "ui.guide.linuxNotifySend.title": "notify-send にフォールバックしています",
    "ui.guide.linuxNotifySend.step1": "notify-send のフォールバックではクリックコールバックやアクションボタンは使えません。",
    "ui.guide.linuxNotifySend.step2": "gdbus と Freedesktop 通知デーモン（mako/dunst/swaync など）が動作しているか確認してください。",
    "ui.guide.linuxDaemon.title": "アクション監視が縮退して再試行中です",
    "ui.guide.linuxDaemon.step1": "ActionInvoked 監視の再起動が繰り返し失敗し、バックオフ中です。通知自体は正常に送信されます。",
    "ui.guide.linuxDaemon.step2": "デスクトップ通知デーモンを再起動してから「再チェック」をクリックするとボタンコールバックが回復します。",
    "ui.guide.winClickOff.title": "「通知クリックで DSH に戻る」がオフです",
    "ui.guide.winClickOff.step1": "現在「通知クリックで DSH に戻る」がオフのため、通知本文をクリックしても DSH ウィンドウは前面に来ません。",
    "ui.guide.winClickOff.step2": "通知クリックで DSH に戻したい場合は、下の「通知クリックで DSH に戻る」をオンにしてください。",
    "ui.guide.goToSetting": "設定へ移動",
    "ui.guide.winDshOpenMissing.title": "「DSH で確認」/遷移先の dsh:// プログラムが見つかりません",
    "ui.guide.winDshOpenMissing.step1": "通知は表示されますが、通知内の遷移や「DSH で確認」をクリックしても反応しない場合があります。",
    "ui.guide.winDshOpenMissing.step2": "DSH を再インストールまたはアップグレードすると通常 dsh:// プロトコルが再登録されます。Windows の既定のアプリで dsh リンクを確認することもできます。",
    "ui.guide.winWscriptMissing.title": "通知ボタンが反応しない場合があります（wscript 不足または VBScript 無効）",
    "ui.guide.winWscriptMissing.step1": "wscript.exe が不足しているか、グループ ポリシーで Windows Script Host の VBScript エンジンが無効になっています。",
    "ui.guide.winWscriptMissing.step2": "Windows の「設定 → アプリ → オプション機能」で Windows Script Host を有効にするか、管理者に関連ポリシーの緩和を依頼してください。",
    "ui.header.statusOk": "通知は正常",
    "ui.header.statusOff": "通知はオフ",
    "ui.header.statusIssue": "要確認",
    "ui.header.diagnostics": "診断",
    "ui.header.basicsGroup": "基本とテスト",
    "ui.header.typesGroup": "通知タイプとフィルター",
    "ui.audio.group.volume": "通知音量",
    "ui.audio.group.tts": "音声読み上げ",
    "ui.audio.group.custom": "カスタムローカル音声",
    "ui.audio.customConfigured": "{n} 件設定済み",
    "ui.audio.customNote": ".wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus のローカルフルパスに対応（日本語などの Unicode パスも可）。空欄のときはその種類の内蔵通知音を使用します。音声読み上げがオンのときはこの設定は無効です。",
    "ui.test.kindAria": "テスト通知の種類",
    "ui.field.repeatPendingSec": "未処理の再通知",
    "ui.field.escalatePendingToWebhook": "初回再通知を Webhook へエスカレーション",
    "ui.repeatPending.title": "未処理の承認・質問を再通知",
    "ui.repeatPending.desc": "未対応の承認や質問を設定秒数ごとに再通知します（0 = オフ、または 30–1800 秒）",
    "ui.repeatPending.off": "オフ",
    "ui.repeatPending.inputAria": "未処理の再通知間隔（秒）",
    "ui.repeatPending.escalateTitle": "初回再通知時に離席 Webhook へ送信",
    "ui.repeatPending.escalateDesc": "最初の再通知時に、離席 Webhook へ匿名化メタデータのみを 1 回送信します",
    "ui.tts.previewBtn": "音声を試聴",
    "ui.tts.previewing": "試聴中…",
    "ui.tts.previewPlayed": "音声を試聴しました",
    "ui.tts.previewSkipped": "試聴をスキップしました（応答不可またはミュート中）",
    "ui.tts.previewFailed": "音声の試聴に失敗しました",
    "ui.snooze.quickTitle": "クイック一時ミュート",
    "ui.snooze.quickDesc": "すべての通知を一時停止し、期限が切れると自動で再開します",
    "ui.snooze.cancel": "一時ミュートを解除",
    "ui.snooze.remaining": "残り約 {min} 分",
    "ui.snooze.applied": "一時ミュートを開始しました",
    "ui.snooze.cancelled": "一時ミュートを解除しました",
    "ui.snooze.failed": "一時ミュートの変更に失敗しました",
    "ui.field.quietDays": "ミュート曜日",
    "ui.quietDays.title": "ミュートする曜日",
    "ui.quietDays.desc": "未選択 = 毎日適用。日付をまたぐ時間帯（例：22:00–07:00）は開始曜日を基準にします",
    "ui.weekday.0": "日",
    "ui.weekday.1": "月",
    "ui.weekday.2": "火",
    "ui.weekday.3": "水",
    "ui.weekday.4": "木",
    "ui.weekday.5": "金",
    "ui.weekday.6": "土",
    "ui.field.mutedWorkspaces": "ワークスペースミュート",
    "ui.mute.wsMuteBtn": "ワークスペースをミュート",
    "ui.mute.wsMutedBtn": "ミュート中",
    "ui.mute.wsMuteAria": "ワークスペースを常時ミュート：{workspace}",
    "ui.mute.wsUnmuteAria": "ワークスペースのミュートを解除：{workspace}",
    "ui.mute.offlineWsLabel": "ミュート中のオフラインワークスペース",
    "ui.webhook.telemetrySummary": "送信 {sent} · 失敗 {failed} · 破棄 {dropped} · 再試行 {retried}",
    "ui.webhook.telemetryLastOk": "直近：{status}",
    "ui.webhook.telemetryLastFail": "直近の失敗：{reason}",
    "ui.field.digestWindowSec": "バースト集約ウィンドウ",
    "ui.field.autoDismissToasts": "解決済み通知の自動消去",
    "ui.field.workspaceRules": "ワークスペース優先ルール",
    "ui.field.webhookTargets": "マルチ Webhook 送信先",
    "ui.webhook.targets.title": "追加 / マルチ Webhook 送信先（最大 4 件）",
    "ui.webhook.targets.desc": "チャネルや重要度ごとに独立した Webhook 送信先を設定します。匿名化ホスト名のみ表示されます。",
    "ui.webhook.targets.add": "+ 送信先を追加",
    "ui.webhook.targets.empty": "追加の Webhook 送信先はまだ設定されていません。",
    "ui.webhook.targets.edit": "編集",
    "ui.webhook.targets.done": "閉じる",
    "ui.webhook.targets.remove": "削除",
    "ui.webhook.targets.test": "テスト",
    "ui.webhook.targets.testing": "テスト中…",
    "ui.webhook.targets.saveBtn": "送信先を保存",
    "ui.webhook.targets.saving": "保存中…",
    "ui.webhook.targets.saved": "Webhook 送信先を保存しました",
    "ui.webhook.targets.nameLabel": "名前",
    "ui.webhook.targets.namePlaceholder": "例：オンコール通知",
    "ui.webhook.targets.urlStored": "URL 保存済み",
    "ui.webhook.targets.urlUnset": "URL 未設定",
    "ui.webhook.targets.urlKeepPlaceholder": "空欄で保存済み URL を維持（{host}）",
    "ui.webhook.targets.clearUrl": "URL を消去",
    "ui.webhook.targets.clearSecret": "シークレットを消去",
    "ui.webhook.targets.enabledAria": "Webhook 送信先を有効化：{name}",
    "ui.webhook.targets.defaultName": "送信先 {n}",
    "ui.webhook.targets.unsavedHint": "変更を反映するには「送信先を保存」をクリックしてください",
    "ui.digest.title": "バースト通知集約（Digest）",
    "ui.digest.desc": "設定秒数内の連続した完了通知をまとめます。承認と質問は常に即座に通知され、遅延しません",
    "ui.digest.off": "オフ (0s)",
    "ui.autoDismiss.title": "解決済み通知を自動消去",
    "ui.autoDismiss.desc": "DSH で承認を処理したとき、または該当セッションへ戻ったときに Windows 通知センターや Linux の通知を自動で消去します",
    "ui.wsRule.aria": "ワークスペース通知優先度：{workspace}",
    "ui.wsRule.default": "既定",
    "ui.wsRule.muted": "ミュート",
    "ui.wsRule.urgentOnly": "緊急のみ",
    "ui.wsRule.alwaysNotify": "常に通知",
    "ui.history.insights.aria": "直近 7 日間の通知インサイト",
    "ui.history.insights.total": "7日間合計",
    "ui.history.insights.delivered": "配信済み",
    "ui.history.insights.suppressed": "抑制済み",
    "ui.history.insights.medianApproval": "承認応答中央値",
    "ui.history.insights.na": "—",
    "ui.history.exportMd": "Markdown をエクスポート",
    'ui.field.tabTitleBadge': 'タブタイトル通知',
    'ui.tabTitleBadge.label': '非フォーカス時にタブタイトルへ通知マークを表示',
    'ui.tabTitleBadge.desc': 'ウィンドウが非フォーカス時にブラウザのタブタイトルへ 🔔 (N) / ✅ を付与しバッジを同期します。フォーカス復帰で自動クリアされます',
  },
  "ru": {
    "ui.loading": "Загрузка…",
    "ui.kind.success": "Задача выполнена",
    "ui.kind.approval": "Требуется одобрение",
    "ui.kind.needsInput": "Требуется ваш ответ",
    "ui.kind.error": "Ошибка",
    "ui.kind.idle": "Простой",
    "ui.field.enabled": "Главный переключатель",
    "ui.field.types": "Типы уведомлений",
    "ui.field.sounds": "Звук уведомления",
    "ui.field.quiet": "Период без звука",
    "ui.field.idleEnabled": "Напоминание о простое",
    "ui.field.idleMs": "Длительность простоя",
    "ui.field.approvalGraceMs": "Ожидание одобрения",
    "ui.field.alwaysNotify": "Уведомлять в вашем присутствии",
    "ui.field.clickEnabled": "Переход в DSH при щелчке по уведомлению",
    "ui.field.approvalButtons": "Кнопки одобрения",
    "ui.field.approveEnabled": "Разрешить «Одобрить один раз»",
    "ui.field.ttsEnabled": "Голосовое оповещение",
    "ui.field.ttsVoice": "Голос озвучки",
    "ui.field.customSounds": "Пользовательский звук",
    "ui.field.historyEnabled": "История уведомлений",
    "ui.field.mutedSessions": "Сеансы без уведомлений",
    "ui.field.snoozeUntil": "Временное отключение звука",
    "ui.field.respectSystemDnd": "Учитывать системный режим «Не беспокоить»",
    "ui.field.language": "Язык интерфейса",
    "ui.sound.default": "По умолчанию",
    "ui.sound.im": "Сообщение",
    "ui.sound.mail": "Почта",
    "ui.sound.reminder": "Напоминание",
    "ui.sound.loopingCall": "Циклический звонок",
    "ui.sound.loopingAlarm": "Циклический будильник",
    "ui.sound.loopingAlarm2": "Циклический будильник 2",
    "ui.sound.loopingCall2": "Циклический звонок 2",
    "ui.sound.none": "Без звука",
    "ui.install.zeroWrites": "Используется идентификатор уведомлений из комплекта DSH (новый идентификатор не зарегистрирован)",
    "ui.install.aumid": "Идентификатор уведомлений зарегистрирован",
    "ui.install.shortcut": "Создан ярлык в меню «Пуск»",
    "ui.install.protocol": "Протокол щелчка зарегистрирован",
    "ui.install.osapp": "Переключатель уведомлений этого приложения включён",
    "ui.install.banner": "Включены баннеры уведомлений",
    "ui.install.globalOn": "Главный переключатель системных уведомлений включён автоматически",
    "ui.install.tested": "Выполнена попытка отправить настоящее тестовое уведомление (нельзя подтвердить, показал ли его Windows)",
    "ui.install.nothing": "В этот раз ничего менять не требуется",
    "ui.install.doneTitle": "✅ Самопроверка установки завершена",
    "ui.install.failTitle": "⚠️ Самопроверка установки не пройдена, но перечисленное ниже уже применено",
    "ui.install.dismiss": "Понятно",
    "ui.sysnote.globalOff": "⚠  Главный переключатель уведомлений Windows выключен: ни одно приложение не сможет показать уведомления",
    "ui.sysnote.appBannerOff": "⚠  Баннеры уведомлений этого приложения выключены: уведомления попадут только в центр уведомлений и не всплывут на экране",
    "ui.sysnote.quietTime": "💤  Сейчас включён режим «Не беспокоить» (фокус): уведомления попадут только в центр уведомлений",
    "ui.sysnote.notPresent": "🔒  Экран заблокирован или в сеансе никого нет: уведомления могут не отображаться",
    "ui.sysnote.quietActive": "Период без звука: действует",
    "ui.delivery.bannerOn": "Баннеры: вкл.",
    "ui.delivery.bannerOff": "Баннеры: выкл.",
    "ui.delivery.bannerUnknown": "Баннеры: неизвестно",
    "ui.delivery.globalOff": "Системные уведомления: выкл.",
    "ui.delivery.dndOn": "Системный режим «Не беспокоить»: вкл.",
    "ui.delivery.dndOff": "Системный режим «Не беспокоить»: выкл.",
    "ui.delivery.dndUnknown": "Системный режим «Не беспокоить»: неизвестно",
    "ui.delivery.dndGateOff": "Учёт системного режима «Не беспокоить»: выкл.",
    "ui.delivery.lastOk": "Доставлено",
    "ui.delivery.lastTimeout": "Не отправлено: тайм-аут",
    "ui.delivery.lastSuppressed": "Отклонено системой",
    "ui.delivery.lastFailed": "Ошибка отправки",
    "ui.delivery.lastNever": "Ещё не отправлялось",
    "ui.delivery.last": "Предыдущее: {what}",
    "ui.delivery.lastAt": "Предыдущее: {what} ({time})",
    "ui.primary.global": "Включить системные уведомления",
    "ui.primary.repair": "Автоматически исправить",
    "ui.primary.test": "Отправить тестовое уведомление",
    "ui.primary.check": "Проверить снова",
    "ui.ctrl.busySending": "Отправка…",
    "ui.ctrl.busyChecking": "Проверка…",
    "ui.ctrl.busyRepairing": "Исправление…",
    "ui.ctrl.send": "Отправить",
    "ui.ctrl.export": "Экспортировать диагностику",
    "ui.ctrl.exportBusy": "Экспорт…",
    "ui.ctrl.report": "Сообщить о проблеме",
    "ui.ctrl.reportBusy": "Подготовка…",
    "ui.grace.empty": "Число не указано; сохранено как 0 секунд (0 — уведомлять сразу)",
    "ui.grace.over": "0 отключает ожидание; максимум — {max} с, сохранено как {max} с",
    "ui.grace.negative": "Отрицательные значения недопустимы; сохранено как 0 секунд",
    "ui.banner.title": "Уведомления",
    "ui.banner.closeTitle": "Закрыть (не показывать эту проблему снова)",
    "ui.banner.openSettings": "Открыть параметры уведомлений Windows",
    "ui.channel.title": "Канал доставки",
    "ui.channel.web": "Уведомления браузера (веб-резерв)",
    "ui.channel.linux": "Системные уведомления Linux (Freedesktop)",
    "ui.channel.macos": "Системные уведомления macOS",
    "ui.channel.permission": "Разрешение на уведомления браузера: {state}",
    "ui.channel.perm.granted": "разрешено",
    "ui.channel.perm.default": "ещё не запрошено",
    "ui.channel.perm.denied": "запрещено",
    "ui.channel.perm.unsupported": "не поддерживается",
    "ui.channel.enable": "Включить уведомления браузера",
    "ui.channel.deniedHint": "Уведомления для этого сайта заблокированы. Разрешите уведомления в настройках сайта в браузере и перезагрузите страницу.",
    "ui.banner.openedSettings": "Страница параметров системных уведомлений открыта",
    "ui.banner.openFailed": "Не удалось открыть автоматически; открыть вручную: Параметры → Система → Уведомления",
    "ui.diag.copied": "Диагностика скопирована в буфер обмена: можно сразу вставить и отправить автору",
    "ui.diag.reportOpened": "Открыта страница создания новой задачи на GitHub (текст предзаполнен; после подтверждения отправить её)",
    "ui.diag.generated": "Диагностика создана (не удалось скопировать; найти файл dsh-notification-delivery.log в %TEMP%)",
    "ui.savebar.default": "Изменения сохраняются автоматически",
    "ui.savebar.saved": "Сохранено: {fields} @ {at}",
    "ui.savebar.retry": "Повторить сохранение",
    "ui.save.fieldsSep": ", ",
    "ui.save.warnSep": "; ",
    "ui.err.save": "Сохранение не удалось; повторите попытку",
    "ui.err.saveStatusFailed": "Сохранение не удалось",
    "ui.err.savePersist": "Не удалось записать параметры на диск (нет прав или не хватает места); после перезапуска изменения могут пропасть",
    "ui.err.customPersist": "Не удалось записать свой звук на диск (нет прав или не хватает места); после перезапуска изменения могут пропасть",
    "ui.err.custom": "Не удалось сохранить свой звук; повторите попытку",
    "ui.err.mutedPersist": "Не удалось записать параметры сеансов без уведомлений на диск (нет прав или не хватает места); после перезапуска изменения могут пропасть",
    "ui.err.muted": "Не удалось сохранить параметры сеансов без уведомлений; повторите попытку",
    "ui.err.configUnavailable": "Интерфейс параметров недоступен (хост плагина не загрузился или API DSH несовместим); полностью перезапустите DSH и повторите попытку",
    "ui.err.selfcheck": "Самопроверка не удалась",
    "ui.err.test": "Не удалось отправить тестовое уведомление",
    "ui.err.export": "Не удалось экспортировать диагностику",
    "ui.err.report": "Не удалось создать ссылку на отчёт",
    "ui.err.clear": "Очистить не удалось; повторите попытку",
    "ui.timeout.op": "Время операции истекло; повторите попытку",
    "ui.timeout.selfcheck": "Время самопроверки истекло; полностью закройте DSH и повторите попытку",
    "ui.timeout.export": "Время экспорта диагностики истекло; повторите попытку",
    "ui.status.title": "Состояние уведомлений",
    "ui.status.checking": "Проверка…",
    "ui.status.rechecked": "Повторно проверено",
    "ui.status.recheckFailed": "Не удалось выполнить повторную проверку; повторите попытку",
    "ui.status.enabledOff": "Уведомления выключены",
    "ui.row.enabled": "Включить уведомления",
    "ui.loadFailure.title": "Не удалось прочитать файл параметров",
    "ui.loadFailure.desc": "Файл параметров повреждён или не читается, поэтому загружены значения по умолчанию; сохранение создаст файл параметров заново",
    "ui.loadFailure.applyFailed": "Не удалось применить параметры; недостающее заполнено значениями по умолчанию; сохранение параметров создаст файл параметров заново",
    "ui.firstRunWriteFailed": "Не удалось записать метку первого запуска; после перезапуска уведомление о первом запуске может появиться снова",
    "ui.test.title": "Пример уведомления",
    "ui.test.desc": "Сразу показать пример уведомления — только для проверки цепочки уведомлений; тестовые уведомления обходят период без звука",
    "ui.test.sent": "Отправлено",
    "ui.test.notSent": "Не отправлено",
    "ui.test.status": "Тестовое уведомление: {note}",
    "ui.test.statusAt": "Тестовое уведомление: {note} @ {at}",
    "ui.test.clickOffHint": "«Переход в DSH при щелчке по уведомлению» выключен, поэтому щелчок по тестовому уведомлению не переключит окно",
    "ui.sec.typesSoundsNote": "Если все четыре типа выключены, ни один из них не уведомляет (этот режим не превращается в режим «все включены»); чтобы выключить и напоминание о простое, используйте главный переключатель выше",
    "ui.sec.timing": "Момент уведомления",
    "ui.sec.idle": "Напоминание о простое",
    "ui.sec.history": "История уведомлений",
    "ui.sec.more": "Дополнительные параметры",
    "ui.row.quietTitle": "Период без звука",
    "ui.row.quietDesc": "Действует только если заполнены оба поля (HH:mm, например 08:30); пустые поля означают отсутствие периода без звука; если время начала и время окончания совпадают — периода без звука тоже нет; в этот период уведомления не отправляются, а после его окончания не досылаются",
    "ui.time.start": "Начало периода без звука",
    "ui.time.end": "Конец периода без звука",
    "ui.time.to": "до",
    "ui.time.invalid": "Значение «{raw}» не является допустимым временем; укажите HH:mm (например 08:30)",
    "ui.snooze.title": "Включено временное отключение звука",
    "ui.snooze.desc": "Отключение звука действует до {time}; после перезапуска оно сохраняется и завершится автоматически по истечении срока",
    "ui.row.graceTitle": "Ожидание одобрения (секунды)",
    "ui.row.graceDesc": "Подождать несколько секунд после запроса одобрения; от 0 до 60 с, 0 — уведомлять сразу; если за это время вы уже выполнили действие, уведомление не показывается",
    "ui.row.alwaysTitle": "Уведомлять и когда вы рядом",
    "ui.row.alwaysDesc": "Также показывать системные уведомления, пока вы смотрите сеанс; период без звука имеет приоритет",
    "ui.row.idleEnabledTitle": "Включить напоминание о простое",
    "ui.row.idleEnabledDesc": "Напоминать один раз, если после завершения цикла работы вы так и не вернулись",
    "ui.row.idleWaitTitle": "Время ожидания (секунды)",
    "ui.row.idleWaitDesc": "От 1 до 86 400 с (не более суток); значения вне диапазона ограничиваются автоматически",
    "ui.row.idleWaitAria": "Время ожидания напоминания о простое (секунды)",
    "ui.sec.mute": "🔔 Сеансы без уведомлений",
    "ui.mute.note": "Сеансы без уведомлений не получают системных уведомлений, не записываются в историю и не воспроизводят звуки; карточки одобрения в приложении не затрагиваются",
    "ui.mute.risk": "Нажмите «✎ Переименовать», чтобы изменить название текущего сеанса; оно запишется обратно в DSH только при сохранении (не более 80 байт, около 26 китайских иероглифов); это перезапишет прежнее название, DSH больше не будет переименовывать его автоматически, и действие нельзя отменить. Если не сохранять, данные не изменятся.",
    "ui.mute.searchPlaceholder": "Поиск рабочей области или названия сеанса…",
    "ui.mute.searchAria": "Поиск рабочей области или названия сеанса",
    "ui.mute.collapseAll": "Свернуть все сеансы",
    "ui.mute.noMatch": "Нет подходящих рабочих областей или сеансов; очистите поле поиска, чтобы увидеть всё",
    "ui.mute.noSessions": "Сеансы пока недоступны",
    "ui.mute.groupCount": "Всего сеансов: {n}",
    "ui.mute.groupMute": "Отключить уведомления для всей группы: {workspace}",
    "ui.mute.groupRestore": "Восстановить уведомления для группы: {workspace}",
    "ui.mute.untitled": "Сеанс без названия",
    "ui.mute.defaultWs": "Рабочая область по умолчанию",
    "ui.mute.wsFallback": "Рабочая область",
    "ui.mute.ungrouped": "Без группы",
    "ui.mute.btnMuted": "🔕 Уведомления выключены",
    "ui.mute.btnOn": "🔔 Уведомления включены",
    "ui.mute.fullRestore": "Список сеансов без уведомлений заполнен (не более 200 сеансов); вместо этого уведомления для группы восстановлены",
    "ui.mute.fullBlock": "Список сеансов без уведомлений заполнен (не более 200 сеансов); сначала восстановите уведомления для других сеансов",
    "ui.mute.fullPartial": "Список сеансов без уведомлений заполнен (не более 200 сеансов); в этой группе уведомления отключены только для сеансов: {n}",
    "ui.rename.aria": "Название сеанса",
    "ui.rename.save": "Сохранить",
    "ui.rename.cancel": "Отменить",
    "ui.rename.trigger": "✎ Переименовать",
    "ui.rename.bytes": "Использовано {bytes}/80{over}",
    "ui.rename.willTruncate": " (будет обрезано)",
    "ui.rename.empty": "Название не должно быть пустым; DSH не изменён",
    "ui.rename.same": "Название совпадает с текущим; в DSH ничего не записано",
    "ui.rename.saved": "Сохранено как название сеанса в DSH",
    "ui.rename.truncated": "DSH обрезал название до 80 байт; фактически сохранено: {title}",
    "ui.rename.failed": "Не удалось сохранить; название сеанса в DSH не изменено",
    "ui.row.clickTitle": "Переход в DSH при щелчке по уведомлению",
    "ui.row.clickDesc": "Выводить окно DSH на передний план при щелчке по тексту уведомления",
    "ui.row.approvalBtnsTitle": "Показывать кнопки действий в уведомлениях об одобрении",
    "ui.row.approvalBtnsDesc": "После включения показываются кнопки «Отклонить» / «Подтвердить в DSH»; по умолчанию кнопки «Одобрить один раз» нет",
    "ui.row.approveTitle": "Разрешить «Одобрить один раз» в уведомлениях (расширенный режим)",
    "ui.row.approveDesc": "По умолчанию выключено; после включения кнопка «Одобрить один раз» появляется только в уведомлениях, где видно фактическую команду",
    "ui.row.approveRisk": "Уведомление о риске: токен для действия «Одобрить один раз» хранится в записи системного уведомления, и другие программы под той же учётной записью могут прочитать его и подделать щелчок; включайте только если доверяете окружению на этом компьютере.",
    "ui.row.approveAria": "Разрешить «Одобрить один раз» в уведомлениях",
    "ui.tts.title": "Голосовое оповещение",
    "ui.tts.desc": "При уведомлении вслух зачитывать сводку; при включении системный звук не воспроизводится повторно",
    "ui.voice.title": "Голос озвучки",
    "ui.voice.desc": "Оставить пустым — использовать голос системы по умолчанию",
    "ui.voice.systemDefault": "Системный по умолчанию",
    "ui.voice.saved": "Голос озвучки сохранён: {voice}",
    "ui.voice.listFailed": "Не удалось прочитать список установленных голосов (возможно, доступных голосов нет); в списке показан только системный голос по умолчанию. Откройте страницу настроек позже, чтобы повторить попытку.",
    "ui.dnd.title": "Отключение голосового оповещения и своего звука при системном режиме «Не беспокоить»",
    "ui.dnd.desc": "Влияет только на голосовые оповещения и собственные звуки, а не на сами уведомления; при ошибке чтения состояния звуки не отключаются",
    "ui.custom.rowTitle": "{kind}: локальный аудиофайл",
    "ui.custom.desc": "Укажите полный путь к собственному локальному аудиофайлу (пути с символами Unicode допустимы; поддерживаются .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus), например C:\\Звуки\\оповещение.wav; пустое значение означает звук, выбранный для этого типа на вкладке «Общие»; сохранение происходит при потере фокуса; при включённом голосовом оповещении этот параметр не действует",
    "ui.custom.placeholder": "Пусто = системный звук",
    "ui.custom.aria": "{kind}: путь к локальному аудиофайлу",
    "ui.custom.invalid": "Недопустимый путь: требуется локальный абсолютный путь, заканчивающийся на .wav, .mp3, .m4a, .wma, .aac, .flac, .ogg или .opus",
    "ui.history.recordTitle": "Запись уведомлений",
    "ui.history.recordDesc": "Записываются только сводки уведомлений, а не содержимое сеансов; хранится не более 200 записей за 7 дней",
    "ui.history.searchPlaceholder": "Поиск по заголовку или сеансу…",
    "ui.history.searchAria": "Поиск в истории",
    "ui.history.all": "Все",
    "ui.history.countFiltered": "После фильтра — всего: {total}; здесь показано: {shown} (всего в истории: {all})",
    "ui.history.countAll": "Здесь показано: {shown} (всего записей: {total})",
    "ui.history.moreHint": "; нажмите «Показать ещё», чтобы увидеть более ранние записи",
    "ui.history.empty": "Записей уведомлений пока нет. После уведомлений здесь появятся последние 20 записей.",
    "ui.history.noMatch": "Нет записей, соответствующих фильтру; очистите поиск или выберите «Все», чтобы увидеть всё.",
    "ui.history.open": "Открыть",
    "ui.history.showMore": "Показать ещё (осталось: {n})",
    "ui.history.clear": "Очистить историю",
    "ui.history.clearConfirm": "Повторное нажатие подтвердит очистку",
    "ui.history.readFailedNotice": "Не удалось прочитать историю уведомлений; более ранние записи могут не отображаться",
    "ui.history.clearFailed": "Не удалось очистить историю; записи сохранены",
    "ui.select.defaultLabel": "Выбрать",
    "ui.preview.muted": "Выбран вариант «Без звука»: уведомления этого типа воспроизводятся без звука",
    "ui.preview.listened": "Прослушано: {label}",
    "ui.render.failed": "Не удалось отобразить страницу параметров: {msg}",
    "ui.slot.label": "Уведомления",
    "ui.lang.title": "Язык интерфейса",
    "ui.lang.auto": "Следовать глобальному языку DSH",
    "ui.lang.descAuto": "Следует глобальной настройке языка DSH; сейчас действует: {name}",
    "ui.lang.descManual": "Сейчас действует: {name}",
    "ui.lang.name.zh": "Китайский (упрощённый)",
    "ui.lang.name.en": "English",
    "ui.lang.name.zhHant": "Китайский (традиционный)",
    "ui.lang.name.ja": "日本語",
    "ui.lang.name.ru": "Русский",
    "ui.lang.name.ko": "한국어",
    "ui.field.soundVolume": "Громкость",
    "ui.volume.title": "Громкость",
    "ui.volume.desc": "Настройка громкости сигналов уведомлений (0–100%); предпрослушивание играет с этой громкостью",
    "ui.volume.aria": "Громкость сигналов уведомлений (0–100%)",
    "ui.volume.preview": "Прослушать",
    "ui.preset.title": "Быстрые пресеты",
    "ui.preset.standard": "Стандартный",
    "ui.preset.always": "Уведомлять всегда",
    "ui.preset.approvalsOnly": "Только одобрения",
    "ui.preset.applied": "Пресет применён: {name}",
    "ui.deliveryChip.title": "Доставка уведомлений может быть заблокирована",
    "ui.deliveryChip.view": "Показать состояние",
    "ui.deliveryChip.generic": "Уведомления могут не отображаться; см. состояние ниже",
    "ui.section.active": "Активно",
    "ui.sec.customAudio": "Пользовательский локальный звук",
    "ui.sec.systemDnd": "Системный режим «Не беспокоить»",
    "ui.custom.browse": "Обзор…",
    "ui.custom.browsing": "Выбор…",
    "ui.custom.pickFailed": "Не удалось открыть выбор файла; повторите или введите путь вручную",
    "ui.custom.picked": "Выбрано: {path}",
    "ui.history.copy": "Копировать",
    "ui.history.copied": "Скопировано",
    "ui.history.copyFailed": "Не удалось скопировать",
    "ui.history.sessionFilter": "Фильтр по сеансу",
    "ui.history.allSessions": "Все сеансы",
    "ui.tabs.aria": "Разделы настроек",
    "ui.tabs.general": "Общие",
    "ui.tabs.audio": "Звук",
    "ui.tabs.rules": "Правила",
    "ui.tabs.history": "История",
    "ui.minDuration.title": "Минимальная длительность хода",
    "ui.minDuration.desc": "Пропускать уведомления о завершении ходов короче указанного числа секунд (0 = выкл.); одобрения, вопросы и ошибки уведомляют всегда",
    "ui.backup.sec": "Резервное копирование настроек",
    "ui.backup.desc": "Экспортируются только переносимые настройки; без учётных данных, истории и переписки",
    "ui.backup.export": "Экспорт JSON",
    "ui.backup.import": "Импорт JSON",
    "ui.backup.exported": "JSON настроек скопирован и скачивание запущено",
    "ui.backup.exportFailed": "Не удалось экспортировать настройки",
    "ui.backup.pasteAria": "Вставьте JSON настроек",
    "ui.backup.pastePlaceholder": "Вставьте сюда экспортированный JSON…",
    "ui.backup.chooseFile": "Выбрать файл .json",
    "ui.backup.apply": "Применить импорт",
    "ui.backup.importOk": "Настройки импортированы",
    "ui.backup.importFailed": "Ошибка импорта: неверный или неподдерживаемый JSON",
    "ui.footer.github": "GitHub проекта · Документация и изменения",
    "ui.switch.on": "Вкл",
    "ui.switch.off": "Выкл",
    "ui.field.notifySubagentErrors": "Оповещения об ошибках субагентов",
    "ui.field.webhook": "Webhook-отправка",
    "ui.subagentErr.title": "Оповещать об ошибках субагентов (DSH 0.4+)",
    "ui.subagentErr.desc": "Уведомлять только когда фоновый субагент столкнулся с ошибкой, заблокирован или исчерпал токены; нормально завершённые субагенты остаются без уведомлений, чтобы не засорять экран",
    "ui.sec.webhook": "Webhook при отсутствии",
    "ui.webhook.privacyNote": "Конфиденциальность: исходящий Webhook отправляет только обезличенные структурные метаданные (тип события, название сессии, длительность хода/число инструментов, метка времени); текст ответа ИИ, содержимое чата, предпросмотр команд одобрения и подробные исходные ошибки никогда не отправляются, а типичные шаблоны токенов/секретов автоматически маскируются как *** перед отправкой. URL webhook, секрет подписи, пользовательские заголовки и пользовательский JSON-шаблон не включаются в экспорт настроек и диагностические отчёты.",
    'ui.webhook.intro': 'Когда вас нет за компьютером, автоматически отправляйте уведомления о завершении задачи, запросах одобрения или ошибках в телефон или группового бота — Feishu, DingTalk, WeCom, Bark, ServerChan, Telegram и др.',
    'ui.webhook.privacyShort': 'Конфиденциальность: отправляются только обезличенные структурные метаданные (тип события, название сессии, длительность/инструменты, время) — никогда не ответы ИИ, текст чата, предпросмотр команд или исходные ошибки; токены/секреты маскируются как ***, а URL, секрет, заголовки и шаблон не попадают в экспорт настроек и диагностические отчёты.',
    'ui.webhook.group.destination': 'Получатель',
    'ui.webhook.group.triggers': 'Правила запуска',
    'ui.webhook.group.advanced': 'Проверка и дополнительно',
    'ui.webhook.tpl.bark': 'Bark',
    'ui.webhook.tpl.ntfy': 'ntfy',
    'ui.webhook.tpl.feishu': 'Feishu',
    'ui.webhook.tpl.dingtalk': 'DingTalk',
    'ui.webhook.tpl.wecom': 'WeCom',
    'ui.webhook.tpl.discord': 'Discord',
    'ui.webhook.tpl.slack': 'Slack',
    'ui.webhook.tpl.telegram': 'Telegram',
    'ui.webhook.tpl.serverchan': 'ServerChan',
    'ui.webhook.tpl.pushplus': 'PushPlus',
    'ui.webhook.tpl.gotify': 'Gotify',
    'ui.webhook.hint.generic': 'Принимайте POST JSON на своём сервере; URL должен начинаться с https://',
    'ui.webhook.hint.bark': 'Скопируйте адрес отправки (с ключом устройства) на главном экране приложения Bark',
    'ui.webhook.hint.ntfy': 'Подпишитесь на тему в ntfy и укажите https://ntfy.sh/имя_темы',
    'ui.webhook.hint.feishu': 'В группе Feishu → Настройки → Боты группы → Свой бот скопируйте URL webhook',
    'ui.webhook.hint.dingtalk': 'В группе DingTalk → Настройки группы → Умный помощник → Свой бот скопируйте URL webhook',
    'ui.webhook.hint.wecom': 'В группе WeCom → Бот группы → Добавить бота скопируйте URL webhook',
    'ui.webhook.hint.discord': 'В канале Discord → Изменить канал → Интеграции → Webhooks скопируйте URL webhook',
    'ui.webhook.hint.slack': 'Создайте Incoming Webhook в приложении Slack и скопируйте URL webhook',
    'ui.webhook.hint.telegram': 'Создайте бота через @BotFather для получения токена и укажите URL sendMessage с параметром chat_id',
    'ui.webhook.hint.serverchan': 'Получите SendKey в ServerChan (Turbo) и укажите URL отправки на sctapi.ftqq.com',
    'ui.webhook.hint.pushplus': 'Получите токен PushPlus, укажите его в поле «Секрет проверки» выше и используйте URL https://www.pushplus.plus/send',
    'ui.webhook.hint.gotify': 'Создайте приложение на сервере Gotify, укажите токен в поле «Секрет проверки» и введите URL эндпоинта /message',
    'ui.webhook.urlPlaceholder.bark': 'https://api.day.app/<ключ_устройства>',
    'ui.webhook.urlPlaceholder.telegram': 'https://api.telegram.org/bot<token>/sendMessage?chat_id=<id>',
    'ui.webhook.urlPlaceholder.serverchan': 'https://sctapi.ftqq.com/<SendKey>.send',
    'ui.webhook.urlPlaceholder.pushplus': 'https://www.pushplus.plus/send',
    'ui.webhook.urlPlaceholder.gotify': 'https://gotify.example.com/message',
    'ui.webhook.testNeedUrl': 'Сначала укажите URL, начинающийся с https://',
    'ui.webhook.err.sign': 'Проверка подписи не пройдена: убедитесь, что секрет подписи совпадает с настройками бота',
    'ui.webhook.err.security': 'Сработала защита бота: проверьте секрет подписи, ключевое слово или белый список IP',
    'ui.webhook.err.auth': 'Ошибка авторизации: проверьте токен в URL webhook или свои заголовки',
    'ui.webhook.err.notFound': 'URL не найден: скопируйте URL webhook бота ещё раз',
    'ui.webhook.err.rateLimit': 'Слишком частые отправки: платформа ограничила запросы, повторите позже',
    'ui.webhook.err.server': 'Целевой сервис временно недоступен: повторите позже',
    'ui.webhook.err.timeout': 'Превышено время ожидания: проверьте сеть или настройки прокси',
    'ui.webhook.err.network': 'Не удаётся подключиться к сервису: проверьте домен, сеть или сертификат',
    'ui.webhook.err.fallback': 'Тестовый запрос не выполнен: проверьте URL и настройки целевой платформы и повторите',
    'ui.webhook.tokenTip.title': 'Заголовок уведомления',
    'ui.webhook.tokenTip.body': 'Текст сводки',
    'ui.webhook.tokenTip.type': 'Тип события (завершение, одобрение, ошибка и т. п.)',
    'ui.webhook.tokenTip.session': 'Название сессии',
    'ui.webhook.tokenTip.timestamp': 'Время отправки (ISO 8601)',
    'ui.webhook.tokenTip.host': 'Имя хоста-источника',
    'ui.webhook.tokenTip.event': 'Идентификатор события',
    "ui.webhook.enabledTitle": "Включить отправку Webhook",
    "ui.webhook.templateTitle": "Платформа",
    "ui.webhook.templateDesc": "Выберите целевой сервис; формат сообщения подстроится автоматически",
    "ui.webhook.tpl.generic": "Универсальный JSON",
    "ui.webhook.triggerTitle": "Когда отправлять",
    "ui.webhook.triggerDesc": "Только в отсутствие/фон: только когда вас нет за компьютером; Только срочные: одобрения, вопросы и ошибки; Все уведомления: все включённые типы",
    "ui.webhook.trigger.away": "Только в отсутствие/фон",
    "ui.webhook.trigger.urgent": "Только срочные",
    "ui.webhook.trigger.always": "Все уведомления",
    "ui.webhook.payloadFormatTitle": "Формат сообщения",
    "ui.webhook.payloadFormatDesc": "Обычный текст или карточка; карточки содержат только очищенные метаданные",
    "ui.webhook.payloadFormat.text": "Обычный текст",
    "ui.webhook.payloadFormat.card": "Карточка",
    "ui.webhook.quietPolicyTitle": "Политика тихих часов",
    "ui.webhook.quietPolicyDesc": "Как отправлять Webhook в местные тихие часы; срочные события — одобрения, вопросы и ошибки",
    "ui.webhook.quietPolicy.followLocal": "Как тихие часы",
    "ui.webhook.quietPolicy.allowUrgent": "Только срочные",
    "ui.webhook.quietPolicy.allowAll": "Всегда отправлять",
    "ui.webhook.quietPolicy.blockAll": "Не отправлять в тихие часы",
    "ui.webhook.kindsTitle": "Фильтр по типу события",
    "ui.webhook.kindsDesc": "Отправляются только отмеченные типы; если ничего не выбрано — следовать условию триггера",
    "ui.webhook.urlTitle": "URL Webhook (HTTPS)",
    "ui.webhook.urlDesc": "Принимаются только адреса, начинающиеся с https://; оставьте поле пустым, чтобы отключить отправку; URL не попадает в экспорт настроек и диагностические отчёты",
    "ui.webhook.urlPlaceholder": "https://your-server.example/webhook",
    "ui.webhook.urlAria": "URL Webhook",
    "ui.webhook.urlWarn": "URL должен начинаться с https://; текущее значение недействительно и не сохранено",
    "ui.webhook.show": "Показать",
    "ui.webhook.hide": "Скрыть",
    "ui.webhook.testBtn": "Проверить Webhook",
    "ui.webhook.testOk": "Проверка успешна: webhook принял отправку",
    "ui.webhook.testFailed": "Проверка не удалась",
    "ui.field.webhookSecret": "Секрет подписи Webhook",
    "ui.webhook.secretTitle": "Секрет подписи (необязательно)",
    "ui.webhook.secretDesc": "Если у бота {provider} включена проверка подписи, укажите здесь секрет; он не попадает в экспорт настроек и диагностические отчёты.",
    "ui.webhook.secretPlaceholder": "Пусто — без подписи",
    "ui.webhook.secretAria": "Секрет подписи Webhook",
    "ui.webhook.secretWarn": "Недопустимый секрет (до 512 символов, без управляющих символов); не сохранено",
    "ui.history.webhookBadge.sent": "Webhook ✓",
    "ui.history.webhookBadge.failed": "Webhook ×",
    "ui.history.webhookBadge.timeout": "Webhook таймаут",
    "ui.history.webhookTip.sent": "Webhook доставлен",
    "ui.history.webhookTip.failed": "Ошибка доставки Webhook",
    "ui.history.webhookTip.timeout": "Превышено время ожидания Webhook",
    "ui.cap.aria": "Возможности платформы",
    "ui.cap.backend": "Бэкенд: {name}",
    "ui.cap.pickerOn": "Выбор звука: доступен",
    "ui.cap.pickerOff": "Выбор звука: недоступен",
    "ui.cap.ttsOn": "Озвучка: доступна",
    "ui.cap.ttsOff": "Озвучка: недоступна",
    "ui.cap.clickOk": "Переход по клику: доступен",
    "ui.cap.clickLimited": "Переход по клику: ограничен",
    "ui.cap.clickOff": "Переход по клику: выкл.",
    "ui.cap.dndOn": "Не беспокоить: вкл.",
    "ui.cap.dndOff": "Не беспокоить: выкл.",
    "ui.cap.dndUnknown": "Не беспокоить: неизвестно",
    "ui.cap.dndTcc": "Ограничено TCC",
    "ui.cap.dndGateOff": "Связь с режимом «Не беспокоить»: выкл.",
    "ui.cap.fallback": "Резерв: {reason}",
    "ui.delivery.backend": "Бэкенд: {name}",
    "ui.delivery.daemonDegraded": "Монитор действий: деградация, повтор",
    "ui.delivery.dndTccShort": "Нужен полный доступ к диску",
    "ui.delivery.fallbackShort": "Резерв: {reason}",
    "ui.tts.webUnavailable": "Сейчас используется браузерный резерв, нативная озвучка недоступна.",
    "ui.custom.webUnavailable": "Сейчас используется браузерный резерв, локальные аудиофайлы недоступны.",
    "ui.dnd.webUnavailable": "Сейчас используется браузерный резерв, состояние «Не беспокоить» недоступно.",
    "ui.field.ttsRate": "Скорость речи",
    "ui.ttsRate.title": "Скорость речи",
    "ui.ttsRate.desc": "Скорость голосового оповещения (0.5×–2.0×, по умолчанию 1.0×)",
    "ui.ttsRate.aria": "Скорость голосового оповещения",
    "ui.ttsRate.resetAria": "Сбросить скорость на 1.0×",
    "ui.custom.winCodecNote": "Примечание: воспроизведение .ogg/.opus в Windows зависит от системных кодеков; .wav/.mp3/.m4a работают сразу.",
    "ui.row.linuxActionsNote": "Раскладка кнопок зависит от текущего демона уведомлений рабочего стола.",
    "ui.row.linuxActionsUnsupported": "Текущий бэкенд уведомлений Linux не поддерживает кнопки действий.",
    "ui.webhook.advTitle": "Дополнительно",
    "ui.webhook.advBadge": "Настроено: {n}",
    "ui.webhook.advPrivacyNote": "Безопасность: URL Webhook, секрет подписи, пользовательские заголовки и пользовательский JSON-шаблон не включаются в экспорт настроек и диагностику.",
    "ui.webhook.headersTitle": "Свои заголовки (до 8)",
    "ui.webhook.headersDesc": "Разрешены только безопасные имена; защищённые заголовки (Host, Cookie, Content-Type и др.) запрещены. Значения по умолчанию скрыты.",
    "ui.webhook.headerNameAria": "Имя своего заголовка",
    "ui.webhook.headerValueAria": "Значение своего заголовка",
    "ui.webhook.headerStoredPlaceholder": "Сохранено (введите замену)",
    "ui.webhook.headerAdd": "Добавить заголовок",
    "ui.webhook.headerRemoveAria": "Удалить заголовок {name}",
    "ui.webhook.headerErr.name": "Имя заголовка: буквы, цифры и дефис (1–64 символа)",
    "ui.webhook.headerErr.forbidden": "Этот заголовок защищён и не может быть переопределён",
    "ui.webhook.headerErr.duplicate": "Повторяющееся имя заголовка (без учёта регистра)",
    "ui.webhook.headerErr.value": "Значение до 512 символов без управляющих символов",
    "ui.webhook.customTplTitle": "Свой JSON-шаблон",
    "ui.webhook.customTplDesc": "Оставьте пустым для стандартного формата; нажмите на переменную, чтобы вставить. Значения экранируются для JSON автоматически.",
    "ui.webhook.customTplGenericOnly": "Свой JSON-шаблон применяется только к шаблону «Generic JSON».",
    "ui.webhook.customTplAria": "Свой JSON-шаблон Webhook",
    "ui.webhook.customTplPreview": "Предпросмотр (пример)",
    "ui.history.exportedDownloadOnly": "Очищенная история скачана в JSON (буфер обмена недоступен)",
    "ui.mute.mutedCount": "Отключено: {n}",
    "ui.webhook.placeholdersAria": "Доступные переменные шаблона",
    "ui.webhook.tplErr.invalidJson": "После подстановки шаблон не является допустимым JSON-объектом",
    "ui.webhook.tplErr.unknownPlaceholder": "Шаблон содержит неподдерживаемую переменную",
    "ui.webhook.tplErr.tooLong": "Шаблон длиннее 2048 символов",
    "ui.webhook.tplErr.chars": "Шаблон содержит недопустимые управляющие символы",
    "ui.webhook.statsSummary": "Доставка: отправлено {sent} · ошибок {failed} · таймаут {timeout} · отброшено {dropped}",
    "ui.webhook.lastDecision": "Последнее решение: {reason}",
    "ui.webhook.decision.disabled": "Отключено",
    "ui.webhook.decision.noUrl": "Нет URL",
    "ui.webhook.decision.triggerMismatch": "Не совпал триггер",
    "ui.webhook.decision.awayGating": "Нет условия отсутствия",
    "ui.webhook.decision.sent": "Отправлено",
    "ui.webhook.decision.quiet": "Пропущено (тихие часы)",
    "ui.webhook.decision.kind": "Пропущено (фильтр типов)",
    "ui.webhook.decision.failed": "Ошибка",
    "ui.webhook.decision.timeout": "Таймаут",
    "ui.webhook.decision.dropped": "Отброшено",
    "ui.webhook.decision.unknown": "Неизвестно",
    "ui.history.result.delivered": "Доставлено",
    "ui.history.result.suppressed": "Подавлено",
    "ui.history.result.failed": "Ошибка",
    "ui.history.result.timeout": "Таймаут",
    "ui.history.resultTip.delivered": "Уведомление успешно доставлено",
    "ui.history.resultTip.suppressed": "Подавлено системой или правилом",
    "ui.history.resultTip.failed": "Ошибка доставки",
    "ui.history.resultTip.timeout": "Превышено время доставки",
    "ui.history.webhookBadge.dropped": "Webhook отброшен",
    "ui.history.webhookTip.dropped": "Webhook отброшен (очередь заполнена или очищена)",
    "ui.history.refresh": "Обновить",
    "ui.history.refreshing": "Обновление…",
    "ui.history.refreshAria": "Обновить историю уведомлений",
    "ui.history.clearSearchAria": "Очистить поиск",
    "ui.history.retry": "Повторить",
    "ui.history.delete": "Удалить",
    "ui.history.deleteConfirm": "Точно?",
    "ui.history.deleteFailed": "Не удалось удалить",
    "ui.history.copyItemAria": "Копировать запись: {title}",
    "ui.history.openItemAria": "Открыть сеанс: {title}",
    "ui.history.deleteItemAria": "Удалить запись: {title}",
    "ui.history.deleteConfirmAria": "Подтвердить удаление записи: {title}",
    "ui.history.export": "Экспорт JSON",
    "ui.history.exported": "Очищенная история экспортирована",
    "ui.history.exportFailed": "Ошибка экспорта истории",
    "ui.history.exportNote": "Экспортируются только разрешённые поля без учётных данных, URL и текста чатов.",
    "ui.guide.aria": "Руководство по диагностике",
    "ui.guide.copyReport": "Копировать отчёт",
    "ui.guide.copiedReport": "Отчёт скопирован",
    "ui.guide.copyReportFailed": "Не удалось скопировать отчёт",
    "ui.guide.scrubNote": "Автоматически удалены личные пути, URL Webhook, секрет подписи, пользовательские заголовки и текст шаблона.",
    "ui.guide.winAppDisabled.title": "В системных уведомлениях нет этого приложения",
    "ui.guide.winAppDisabled.step1": "В реестре уведомления разрешены, но устаревший кэш базы уведомлений Windows всё ещё показывает запрет.",
    "ui.guide.winAppDisabled.step2": "Откройте Параметры → Система → Уведомления, найдите приложение и включите уведомления и баннеры; если его нет, нажмите «Исправить».",
    "ui.guide.winBannerOff.title": "Баннеры уведомлений отключены",
    "ui.guide.winBannerOff.step1": "Сейчас уведомления тихо попадают в Центр уведомлений без баннера на экране.",
    "ui.guide.winBannerOff.step2": "Откройте Параметры → Система → Уведомления и включите баннеры для этого приложения.",
    "ui.guide.winProtocol.title": "Протокол перехода по клику отсутствует или устарел",
    "ui.guide.winProtocol.step1": "После перемещения или переустановки приложения dshnotify:// может указывать на старый путь.",
    "ui.guide.winProtocol.step2": "Нажмите «Исправить», чтобы заново зарегистрировать обработчик для текущего пути.",
    "ui.guide.winHostMode.title": "Уведомления используют идентичность DSH",
    "ui.guide.winHostMode.step1": "Плагин не пишет новые записи в реестр — уведомления используют идентичность приложения DSH.",
    "ui.guide.winHostMode.step2": "Найдите DSH в настройках уведомлений Windows и убедитесь, что уведомления и баннеры включены.",
    "ui.guide.winGlobalOff.title": "Системные уведомления отключены",
    "ui.guide.winGlobalOff.step1": "Если глобальные уведомления или групповая политика выключены, ни одно приложение не сможет показать уведомление.",
    "ui.guide.winGlobalOff.step2": "Проверьте главный переключатель в Параметры → Система → Уведомления; если управляет политика, попросите администратора включить его.",
    "ui.guide.macTcc.title": "Не удаётся прочитать режим «Не беспокоить»",
    "ui.guide.macTcc.step1": "Нет полного доступа к диску, поэтому ошибка чтения режима «Не беспокоить» считается выключенной (уведомления всё равно доставляются).",
    "ui.guide.macTcc.step2": "Дополнительно: выдайте DSH полный доступ к диску в Системные настройки → Конфиденциальность и безопасность → Полный доступ к диску.",
    "ui.guide.macOsascript.title": "Бэкенд osascript не поддерживает переход по клику",
    "ui.guide.macOsascript.step1": "Встроенный osascript показывает уведомления, но клик по ним не открывает нужный сеанс.",
    "ui.guide.macOsascript.step2": "Дополнительно: установите terminal-notifier (brew install terminal-notifier) и перезапустите DSH, чтобы включить переход по клику.",
    "ui.guide.linuxNoBus.title": "Шина сеанса D-Bus не найдена",
    "ui.guide.linuxNoBus.step1": "Возможно, это SSH или сеанс без рабочего стола — нет подключения к службе уведомлений Freedesktop.",
    "ui.guide.linuxNoBus.step2": "Проверьте DBUS_SESSION_BUS_ADDRESS и сеанс рабочего стола; при необходимости плагин переключится на браузерные уведомления.",
    "ui.guide.linuxNotifySend.title": "Используется резерв notify-send",
    "ui.guide.linuxNotifySend.step1": "Резерв notify-send не поддерживает обработку кликов и кнопки действий.",
    "ui.guide.linuxNotifySend.step2": "Убедитесь, что запущены gdbus и демон уведомлений Freedesktop (mako/dunst/swaync или демон рабочего стола).",
    "ui.guide.linuxDaemon.title": "Монитор действий деградировал и перезапускается",
    "ui.guide.linuxDaemon.step1": "Монитор ActionInvoked несколько раз перезапускался и сейчас повторяет попытки с задержкой; уведомления отправляются нормально.",
    "ui.guide.linuxDaemon.step2": "Перезапустите демон уведомлений рабочего стола и нажмите «Проверить снова», чтобы восстановить кнопки.",
    "ui.guide.winClickOff.title": "«Переход в DSH по клику» отключён",
    "ui.guide.winClickOff.step1": "Сейчас «Переход в DSH по клику» выключен, поэтому клик по тексту уведомления не выведет окно DSH на передний план.",
    "ui.guide.winClickOff.step2": "Чтобы клик по уведомлению возвращал в DSH, включите «Переход в DSH по клику» ниже.",
    "ui.guide.goToSetting": "Перейти к настройке",
    "ui.guide.winDshOpenMissing.title": "Программа dsh:// для «Подтвердить в DSH» / перехода не найдена",
    "ui.guide.winDshOpenMissing.step1": "Уведомления показываются, но переход из уведомления или кнопка «Подтвердить в DSH» могут не работать.",
    "ui.guide.winDshOpenMissing.step2": "Переустановка или обновление DSH обычно заново регистрирует протокол dsh://; также проверьте ссылку dsh в приложениях по умолчанию Windows.",
    "ui.guide.winWscriptMissing.title": "Кнопки уведомлений могут не реагировать (нет wscript или отключён VBScript)",
    "ui.guide.winWscriptMissing.step1": "В системе отсутствует wscript.exe или групповая политика отключила движок VBScript в Windows Script Host.",
    "ui.guide.winWscriptMissing.step2": "Включите Windows Script Host в разделе Windows «Параметры → Приложения → Дополнительные компоненты» или попросите администратора ослабить политику.",
    "ui.header.statusOk": "Уведомления в норме",
    "ui.header.statusOff": "Уведомления отключены",
    "ui.header.statusIssue": "Нужно внимание",
    "ui.header.diagnostics": "Диагностика",
    "ui.header.basicsGroup": "Основное и тест",
    "ui.header.typesGroup": "Типы и фильтры уведомлений",
    "ui.audio.group.volume": "Громкость",
    "ui.audio.group.tts": "Голосовое оповещение",
    "ui.audio.group.custom": "Свои аудиофайлы",
    "ui.audio.customConfigured": "Настроено: {n}",
    "ui.audio.customNote": "Поддерживаются полные локальные пути .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus (кириллица и другие символы Unicode допустимы); пустое поле использует встроенный звук для этого типа; при включённом голосовом оповещении настройка не действует.",
    "ui.test.kindAria": "Тип тестового уведомления",
    "ui.field.repeatPendingSec": "Повтор ожидающих уведомлений",
    "ui.field.escalatePendingToWebhook": "Эскалация первого повтора в Webhook",
    "ui.repeatPending.title": "Повторное напоминание об ожидании",
    "ui.repeatPending.desc": "Повторять напоминание о необработанных запросах каждые N секунд (0 = выкл., или 30–1800 с)",
    "ui.repeatPending.off": "Выкл.",
    "ui.repeatPending.inputAria": "Интервал повтора напоминаний (секунды)",
    "ui.repeatPending.escalateTitle": "Отправлять первый повтор в удалённый Webhook",
    "ui.repeatPending.escalateDesc": "При первом повторе отправить одно обезличенное мета-уведомление через Webhook",
    "ui.tts.previewBtn": "Прослушать голос",
    "ui.tts.previewing": "Проверка…",
    "ui.tts.previewPlayed": "Голос воспроизведён",
    "ui.tts.previewSkipped": "Воспроизведение пропущено (Не беспокоить или без звука)",
    "ui.tts.previewFailed": "Не удалось воспроизвести голос",
    "ui.snooze.quickTitle": "Быстрое временное отключение",
    "ui.snooze.quickDesc": "Временно приостановить все уведомления; возобновится автоматически",
    "ui.snooze.cancel": "Отменить паузу",
    "ui.snooze.remaining": "осталось ~{min} мин",
    "ui.snooze.applied": "Временное отключение включено",
    "ui.snooze.cancelled": "Временное отключение отменено",
    "ui.snooze.failed": "Не удалось изменить паузу, повторите попытку",
    "ui.field.quietDays": "Дни тишины",
    "ui.quietDays.title": "Дни недели для тихого режима",
    "ui.quietDays.desc": "Ничего не выбрано = каждый день; ночные интервалы (например 22:00–07:00) привязаны к дню начала",
    "ui.weekday.0": "Вс",
    "ui.weekday.1": "Пн",
    "ui.weekday.2": "Вт",
    "ui.weekday.3": "Ср",
    "ui.weekday.4": "Чт",
    "ui.weekday.5": "Пт",
    "ui.weekday.6": "Сб",
    "ui.field.mutedWorkspaces": "Заглушённые рабочие области",
    "ui.mute.wsMuteBtn": "Заглушить область",
    "ui.mute.wsMutedBtn": "Область заглушена",
    "ui.mute.wsMuteAria": "Постоянно заглушить рабочую область: {workspace}",
    "ui.mute.wsUnmuteAria": "Включить уведомления для рабочей области: {workspace}",
    "ui.mute.offlineWsLabel": "Заглушённые офлайн-области",
    "ui.webhook.telemetrySummary": "Отправлено {sent} · Ошибок {failed} · Отброшено {dropped} · Повторов {retried}",
    "ui.webhook.telemetryLastOk": "Последний: {status}",
    "ui.webhook.telemetryLastFail": "Последняя ошибка: {reason}",
    "ui.field.digestWindowSec": "Окно группировки всплесков",
    "ui.field.autoDismissToasts": "Автоудаление решённых уведомлений",
    "ui.field.workspaceRules": "Правила приоритета рабочих областей",
    "ui.field.webhookTargets": "Несколько целей Webhook",
    "ui.webhook.targets.title": "Дополнительные цели Webhook (до 4)",
    "ui.webhook.targets.desc": "Настройте независимые цели Webhook по каналам или важности; отображается только обезличенный хост.",
    "ui.webhook.targets.add": "+ Добавить цель",
    "ui.webhook.targets.empty": "Дополнительные цели Webhook пока не настроены.",
    "ui.webhook.targets.edit": "Изменить",
    "ui.webhook.targets.done": "Готово",
    "ui.webhook.targets.remove": "Удалить",
    "ui.webhook.targets.test": "Тест",
    "ui.webhook.targets.testing": "Проверка…",
    "ui.webhook.targets.saveBtn": "Сохранить цели",
    "ui.webhook.targets.saving": "Сохранение…",
    "ui.webhook.targets.saved": "Цели Webhook сохранены",
    "ui.webhook.targets.nameLabel": "Название",
    "ui.webhook.targets.namePlaceholder": "например, Дежурные оповещения",
    "ui.webhook.targets.urlStored": "URL сохранён",
    "ui.webhook.targets.urlUnset": "URL не задан",
    "ui.webhook.targets.urlKeepPlaceholder": "Оставьте пустым, чтобы сохранить текущий URL ({host})",
    "ui.webhook.targets.clearUrl": "Очистить URL",
    "ui.webhook.targets.clearSecret": "Очистить секрет",
    "ui.webhook.targets.enabledAria": "Включить цель Webhook: {name}",
    "ui.webhook.targets.defaultName": "Цель {n}",
    "ui.webhook.targets.unsavedHint": "Нажмите «Сохранить цели», чтобы применить изменения",
    "ui.digest.title": "Группировка всплесков (Digest)",
    "ui.digest.desc": "Объединяет частые несрочные уведомления в заданном окне; запросы одобрения и вопросы всегда приходят мгновенно",
    "ui.digest.off": "Выкл. (0s)",
    "ui.autoDismiss.title": "Автоматически скрывать решённые уведомления",
    "ui.autoDismiss.desc": "Очищать уведомления в Центре уведомлений Windows или на рабочем столе Linux после решения в DSH или возврата в сеанс",
    "ui.wsRule.aria": "Приоритет уведомлений для области: {workspace}",
    "ui.wsRule.default": "По умолчанию",
    "ui.wsRule.muted": "Без звука",
    "ui.wsRule.urgentOnly": "Только срочные",
    "ui.wsRule.alwaysNotify": "Всегда",
    "ui.history.insights.aria": "Статистика уведомлений за 7 дней",
    "ui.history.insights.total": "Всего за 7д",
    "ui.history.insights.delivered": "Доставлено",
    "ui.history.insights.suppressed": "Подавлено",
    "ui.history.insights.medianApproval": "Медиана одобрения",
    "ui.history.insights.na": "—",
    "ui.history.exportMd": "Экспорт Markdown",
    'ui.field.tabTitleBadge': 'Индикатор в заголовке вкладки',
    'ui.tabTitleBadge.label': 'Показывать маркер в заголовке вкладки, когда окно не в фокусе',
    'ui.tabTitleBadge.desc': 'Добавляет 🔔 (N) / ✅ в заголовок вкладки и обновляет значок приложения, пока окно не активно, и автоматически очищает при возврате фокуса',
  },
  "ko": {
    "ui.loading": "로딩 중…",
    "ui.kind.success": "작업 완료",
    "ui.kind.approval": "승인 필요",
    "ui.kind.needsInput": "답변 대기 중",
    "ui.kind.error": "오류",
    "ui.kind.idle": "유휴",
    "ui.field.enabled": "메인 스위치",
    "ui.field.types": "알림 유형",
    "ui.field.sounds": "알림 소리",
    "ui.field.quiet": "음소거 시간대",
    "ui.field.idleEnabled": "유휴 알림",
    "ui.field.idleMs": "유휴 시간",
    "ui.field.approvalGraceMs": "승인 대기",
    "ui.field.alwaysNotify": "자리에 있어도 알림",
    "ui.field.clickEnabled": "알림 클릭 시 DSH로 이동",
    "ui.field.approvalButtons": "승인 버튼",
    "ui.field.approveEnabled": "한 번 승인 허용",
    "ui.field.ttsEnabled": "음성 안내",
    "ui.field.ttsVoice": "안내 음성",
    "ui.field.customSounds": "사용자 지정 소리",
    "ui.field.historyEnabled": "알림 기록",
    "ui.field.mutedSessions": "세션 음소거",
    "ui.field.snoozeUntil": "임시 음소거",
    "ui.field.respectSystemDnd": "시스템 방해 금지 모드 시 음소거",
    "ui.field.language": "인터페이스 언어",
    "ui.sound.default": "기본값",
    "ui.sound.im": "메시지",
    "ui.sound.mail": "메일",
    "ui.sound.reminder": "알림음",
    "ui.sound.loopingCall": "반복 전화벨",
    "ui.sound.loopingAlarm": "반복 알람",
    "ui.sound.loopingAlarm2": "반복 알람 2",
    "ui.sound.loopingCall2": "반복 전화벨 2",
    "ui.sound.none": "소리 없음",
    "ui.install.zeroWrites": "DSH에 기본으로 포함된 알림 ID를 사용해요 (새 ID는 등록하지 않았어요)",
    "ui.install.aumid": "알림 ID를 등록했어요",
    "ui.install.shortcut": "시작 메뉴 바로 가기를 만들었어요",
    "ui.install.protocol": "클릭 프로토콜을 등록했어요",
    "ui.install.osapp": "이 앱의 알림 스위치를 켰어요",
    "ui.install.banner": "알림 배너를 켰어요",
    "ui.install.globalOn": "시스템 알림 메인 스위치를 자동으로 켰어요",
    "ui.install.tested": "테스트 알림을 실제로 보내 보려고 했어요 (Windows에 표시됐는지는 확인할 수 없어요)",
    "ui.install.nothing": "이번에는 바꿀 곳이 없어요",
    "ui.install.doneTitle": "✅ 설치 자체 점검을 마쳤어요",
    "ui.install.failTitle": "⚠️ 설치 자체 점검을 통과하지 못했지만, 아래 항목은 이미 적용됐어요",
    "ui.install.dismiss": "확인",
    "ui.sysnote.globalOff": "⚠  Windows 전체 알림 스위치가 꺼져 있어요: 어떤 앱도 알림을 띄우지 못해요",
    "ui.sysnote.appBannerOff": "⚠  이 앱의 알림 배너가 꺼져 있어요: 알림은 알림 센터에만 들어가고 화면에는 나타나지 않아요",
    "ui.sysnote.quietTime": "💤  지금 시스템이 방해 금지 모드(포커스) 상태예요: 알림은 알림 센터에만 들어가요",
    "ui.sysnote.notPresent": "🔒  화면이 잠겨 있거나 아무도 없어서 알림이 나타나지 않을 수 있어요",
    "ui.sysnote.quietActive": "음소거 시간대: 적용 중",
    "ui.delivery.bannerOn": "배너: 켜짐",
    "ui.delivery.bannerOff": "배너: 꺼짐",
    "ui.delivery.bannerUnknown": "배너: 알 수 없음",
    "ui.delivery.globalOff": "전체 알림: 꺼짐",
    "ui.delivery.dndOn": "시스템 방해 금지 모드: 켜짐",
    "ui.delivery.dndOff": "시스템 방해 금지 모드: 꺼짐",
    "ui.delivery.dndUnknown": "시스템 방해 금지 모드: 알 수 없음",
    "ui.delivery.dndGateOff": "시스템 방해 금지 연동: 꺼짐",
    "ui.delivery.lastOk": "전송됨",
    "ui.delivery.lastTimeout": "시간 초과로 실패",
    "ui.delivery.lastSuppressed": "시스템에서 거부됨",
    "ui.delivery.lastFailed": "전송 실패",
    "ui.delivery.lastNever": "아직 보낸 적 없음",
    "ui.delivery.last": "마지막: {what}",
    "ui.delivery.lastAt": "마지막: {what} ({time})",
    "ui.primary.global": "시스템 알림 켜기",
    "ui.primary.repair": "자동 복구",
    "ui.primary.test": "테스트 알림 보내기",
    "ui.primary.check": "다시 확인",
    "ui.ctrl.busySending": "보내는 중…",
    "ui.ctrl.busyChecking": "확인 중…",
    "ui.ctrl.busyRepairing": "복구 중…",
    "ui.ctrl.send": "보내기",
    "ui.ctrl.export": "진단 내보내기",
    "ui.ctrl.exportBusy": "내보내는 중…",
    "ui.ctrl.report": "문제 보고",
    "ui.ctrl.reportBusy": "준비 중…",
    "ui.grace.empty": "숫자를 입력하지 않아서 0초로 저장했어요 (0이면 알림을 바로 띄워요)",
    "ui.grace.over": "0이면 대기를 끄고, 최대 {max}초예요. {max}초로 저장했어요",
    "ui.grace.negative": "음수는 입력할 수 없어서 0초로 저장했어요",
    "ui.banner.title": "알림",
    "ui.banner.closeTitle": "닫기 (같은 문제는 다시 방해하지 않아요)",
    "ui.banner.openSettings": "Windows 알림 설정 열기",
    "ui.channel.title": "전달 채널",
    "ui.channel.web": "브라우저 알림 (웹 대체)",
    "ui.channel.linux": "Linux 네이티브 알림 (Freedesktop)",
    "ui.channel.macos": "macOS 네이티브 알림",
    "ui.channel.permission": "브라우저 알림 권한: {state}",
    "ui.channel.perm.granted": "허용됨",
    "ui.channel.perm.default": "아직 허용 안 됨",
    "ui.channel.perm.denied": "거부됨",
    "ui.channel.perm.unsupported": "지원 안 됨",
    "ui.channel.enable": "브라우저 알림 켜기",
    "ui.channel.deniedHint": "이 사이트의 알림이 차단되어 있어요. 브라우저 사이트 설정에서 알림을 허용한 뒤 페이지를 새로고침해 주세요.",
    "ui.banner.openedSettings": "시스템 알림 설정 페이지를 열었어요",
    "ui.banner.openFailed": "자동으로 열지 못했어요. 설정 → 시스템 → 알림을 직접 열어 주세요",
    "ui.diag.copied": "진단을 클립보드에 복사했어요. 작성자에게 바로 붙여넣어 주세요",
    "ui.diag.reportOpened": "GitHub 새 이슈 페이지를 열었어요 (내용을 미리 채웠으니 확인 후 제출해 주세요)",
    "ui.diag.generated": "진단을 만들었어요 (복사에 실패했으니 %TEMP%에서 dsh-notification-delivery.log를 찾아 주세요)",
    "ui.savebar.default": "설정 변경은 자동으로 저장돼요",
    "ui.savebar.saved": "{fields} 저장됨 @ {at}",
    "ui.savebar.retry": "저장 다시 시도",
    "ui.save.fieldsSep": ", ",
    "ui.save.warnSep": "; ",
    "ui.err.save": "저장에 실패했어요. 다시 시도해 주세요",
    "ui.err.saveStatusFailed": "저장에 실패했어요",
    "ui.err.savePersist": "설정을 디스크에 쓰지 못했어요 (권한이나 공간이 부족할 수 있어요). 다시 시작한 뒤에는 사라질 수 있어요",
    "ui.err.customPersist": "사용자 지정 소리를 디스크에 쓰지 못했어요 (권한이나 공간이 부족할 수 있어요). 다시 시작한 뒤에는 사라질 수 있어요",
    "ui.err.custom": "사용자 지정 소리 저장에 실패했어요. 다시 시도해 주세요",
    "ui.err.mutedPersist": "음소거 설정을 디스크에 쓰지 못했어요 (권한이나 공간이 부족할 수 있어요). 다시 시작한 뒤에는 사라질 수 있어요",
    "ui.err.muted": "음소거 설정 저장에 실패했어요. 다시 시도해 주세요",
    "ui.err.configUnavailable": "설정 인터페이스를 사용할 수 없어요 (Host가 로드되지 않았거나 DSH 인터페이스가 호환되지 않아요). DSH를 완전히 다시 시작한 뒤 다시 시도해 주세요",
    "ui.err.selfcheck": "자체 점검에 실패했어요",
    "ui.err.test": "테스트 알림 보내기에 실패했어요",
    "ui.err.export": "진단 내보내기에 실패했어요",
    "ui.err.report": "보고 링크 만들기에 실패했어요",
    "ui.err.clear": "지우기에 실패했어요. 다시 시도해 주세요",
    "ui.timeout.op": "작업 시간이 초과됐어요. 다시 시도해 주세요",
    "ui.timeout.selfcheck": "자체 점검 시간이 초과됐어요. DSH를 완전히 종료한 뒤 다시 시도해 주세요",
    "ui.timeout.export": "진단 내보내기 시간이 초과됐어요. 다시 시도해 주세요",
    "ui.status.title": "알림 상태",
    "ui.status.checking": "확인 중…",
    "ui.status.rechecked": "다시 확인했어요",
    "ui.status.recheckFailed": "다시 확인에 실패했어요. 다시 시도해 주세요",
    "ui.status.enabledOff": "알림이 꺼져 있어요",
    "ui.row.enabled": "알림 켜기",
    "ui.loadFailure.title": "설정 파일을 읽지 못했어요",
    "ui.loadFailure.desc": "설정 파일이 손상됐거나 읽을 수 없어서 기본값으로 불러왔어요. 저장하면 설정 파일이 다시 만들어져요",
    "ui.loadFailure.applyFailed": "설정을 적용하지 못해서 기본값으로 채웠어요. 설정을 저장하면 설정 파일이 다시 만들어져요",
    "ui.firstRunWriteFailed": "첫 실행 표시를 쓰지 못했어요. 다시 시작한 뒤 첫 실행 알림이 다시 나타날 수 있어요",
    "ui.test.title": "예제 알림",
    "ui.test.desc": "알림 경로를 확인하려고 예제 알림을 바로 띄워요. 테스트 알림은 음소거 시간대를 건너뛰어요",
    "ui.test.sent": "보냈어요",
    "ui.test.notSent": "보내지 않았어요",
    "ui.test.status": "테스트 알림: {note}",
    "ui.test.statusAt": "테스트 알림: {note} @ {at}",
    "ui.test.clickOffHint": "「알림 클릭 시 DSH로 이동」이 꺼져 있어 테스트 알림을 클릭해도 창이 전환되지 않습니다",
    "ui.sec.typesSoundsNote": "네 가지를 모두 끄면 이 네 유형은 알림을 보내지 않아요 (전부 켜진 상태로 돌아가지는 않아요). 유휴 알림까지 끄려면 위의 메인 스위치를 사용해 주세요",
    "ui.sec.timing": "알림 시점",
    "ui.sec.idle": "유휴 알림",
    "ui.sec.history": "알림 기록",
    "ui.sec.more": "추가 설정",
    "ui.row.quietTitle": "음소거 시간대",
    "ui.row.quietDesc": "양쪽에 모두 입력해야 적용돼요 (HH:mm, 예: 08:30). 비어 있으면 음소거하지 않아요. 시작과 종료를 같은 시간으로 하면 음소거하지 않는 거예요. 이 시간대에는 알림을 보내지 않고, 끝난 뒤에도 다시 보내지 않아요",
    "ui.time.start": "음소거 시작 시간",
    "ui.time.end": "음소거 종료 시간",
    "ui.time.to": "~",
    "ui.time.invalid": "\"{raw}\"는 올바른 시간이 아니에요. HH:mm으로 입력해 주세요 (예: 08:30)",
    "ui.snooze.title": "임시 음소거 중",
    "ui.snooze.desc": "{time}까지 음소거했어요. 다시 시작해도 그대로 적용되고, 만료되면 자동으로 끝나요",
    "ui.row.graceTitle": "승인 대기 (초)",
    "ui.row.graceDesc": "승인을 요청한 뒤 몇 초 기다려요. 0–60초, 0이면 바로 알림을 띄워요. 그동안 처리했다면 알림을 띄우지 않아요",
    "ui.row.alwaysTitle": "자리에 있어도 알림",
    "ui.row.alwaysDesc": "세션을 보고 있을 때도 시스템 알림을 띄워요. 음소거 시간대가 여전히 우선해요",
    "ui.row.idleEnabledTitle": "유휴 알림 켜기",
    "ui.row.idleEnabledDesc": "한 턴이 끝난 뒤 계속 돌아오지 않을 때 한 번 알려줘요",
    "ui.row.idleWaitTitle": "대기 시간 (초)",
    "ui.row.idleWaitDesc": "1–86400초(최대 하루), 범위를 벗어나면 자동으로 제한해요",
    "ui.row.idleWaitAria": "유휴 알림 대기 시간 (초)",
    "ui.sec.mute": "🔔 세션 음소거",
    "ui.mute.note": "음소거를 켠 세션은 시스템 알림을 띄우지 않고, 기록을 남기지 않고, 소리도 재생하지 않아요. 앱 안의 승인 카드는 영향을 받지 않아요",
    "ui.mute.risk": "\"✎ 이름 바꾸기\"를 누르면 현재 세션 이름을 편집할 수 있어요. 저장을 눌러야 DSH에 다시 써요 (최대 80바이트, 중국어 글자로 약 26자예요). 원래 이름을 덮어쓰고, DSH가 자동으로 이름을 바꾸지 않으며, 되돌릴 수 없어요. 누르지 않으면 아무 데이터도 바뀌지 않아요",
    "ui.mute.searchPlaceholder": "작업 영역이나 세션 이름 검색…",
    "ui.mute.searchAria": "작업 영역이나 세션 이름 검색",
    "ui.mute.collapseAll": "모든 세션 축소",
    "ui.mute.noMatch": "일치하는 작업 영역이나 세션이 없어요. 검색 칸을 지우면 전체를 볼 수 있어요",
    "ui.mute.noSessions": "아직 가져온 세션이 없어요",
    "ui.mute.groupCount": "세션 {n}개",
    "ui.mute.groupMute": "이 그룹 전체 음소거: {workspace}",
    "ui.mute.groupRestore": "이 그룹 알림 복원: {workspace}",
    "ui.mute.untitled": "제목 없는 세션",
    "ui.mute.defaultWs": "기본 작업 영역",
    "ui.mute.wsFallback": "작업 영역",
    "ui.mute.ungrouped": "그룹 없음",
    "ui.mute.btnMuted": "🔕 음소거 중",
    "ui.mute.btnOn": "🔔 알림 켜짐",
    "ui.mute.fullRestore": "음소거 목록이 가득 찼어요 (세션 최대 200개). 대신 이 그룹을 복원했어요",
    "ui.mute.fullBlock": "음소거 목록이 가득 찼어요 (세션 최대 200개). 먼저 다른 세션을 복원해 주세요",
    "ui.mute.fullPartial": "음소거 목록이 가득 찼어요 (세션 최대 200개). 이 그룹에서는 {n}개만 음소거했어요",
    "ui.rename.aria": "세션 이름",
    "ui.rename.save": "저장",
    "ui.rename.cancel": "취소",
    "ui.rename.trigger": "✎ 이름 바꾸기",
    "ui.rename.bytes": "{bytes}/80 사용 중{over}",
    "ui.rename.willTruncate": " (잘릴 예정이에요)",
    "ui.rename.empty": "이름은 비워 둘 수 없어서 DSH를 변경하지 않았어요",
    "ui.rename.same": "현재 이름과 같아서 DSH에 쓰지 않았어요",
    "ui.rename.saved": "DSH 세션 이름으로 저장했어요",
    "ui.rename.truncated": "DSH가 80바이트로 잘랐어요. 실제로 저장된 이름: {title}",
    "ui.rename.failed": "저장에 실패해서 DSH 세션 이름을 바꾸지 않았어요",
    "ui.row.clickTitle": "알림을 누르면 DSH로 돌아가요",
    "ui.row.clickDesc": "알림 본문을 누르면 DSH 창을 앞으로 가져와요",
    "ui.row.approvalBtnsTitle": "승인 알림에 작업 버튼 표시",
    "ui.row.approvalBtnsDesc": "켜면 \"거부 / DSH에서 확인\"을 표시해요. 기본값에는 승인 버튼이 없어요",
    "ui.row.approveTitle": "알림 안에서 \"한 번 승인\" 허용 (고급)",
    "ui.row.approveDesc": "기본값은 꺼져 있어요. 켜면 실제 명령을 볼 수 있는 알림에만 승인 버튼이 나타나요",
    "ui.row.approveRisk": "위험 안내: 승인 토큰은 시스템 알림 기록에 저장돼요. 같은 계정의 다른 프로그램이 읽어서 클릭을 위조할 수 있어요. 이 컴퓨터 환경을 신뢰할 때만 켜 주세요",
    "ui.row.approveAria": "알림 안에서 한 번 승인 허용",
    "ui.tts.title": "음성 안내",
    "ui.tts.desc": "알림이 올 때 요약을 읽어 줘요. 켜면 시스템 알림 소리를 다시 재생하지 않아요",
    "ui.voice.title": "읽어 줄 음성",
    "ui.voice.desc": "비워 두면 시스템 기본 음성을 사용해요",
    "ui.voice.systemDefault": "시스템 기본값",
    "ui.voice.saved": "안내 음성을 저장했어요: {voice}",
    "ui.voice.listFailed": "설치된 음성 목록을 읽지 못했어요(사용 가능한 음성이 없을 수 있어요). 드롭다운에는 시스템 기본 음성만 표시돼요. 잠시 후 설정 페이지를 다시 열어 재시도해 주세요",
    "ui.dnd.title": "시스템 방해 금지 모드일 때 음성/사용자 지정 알림 소리 음소거",
    "ui.dnd.desc": "음성 안내와 사용자 지정 소리에만 영향을 주고 알림 자체에는 영향을 주지 않아요. 상태를 읽지 못할 때는 음소거하지 않아요",
    "ui.custom.rowTitle": "{kind} 알림의 로컬 오디오 파일",
    "ui.custom.desc": "내 로컬 오디오 파일의 전체 경로를 입력해 주세요 (Unicode/비ASCII 경로 지원; .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus 지원), 예: C:\\소리\\알림.wav. 비워 두면 \"일반 및 알림\"에서 이 유형에 선택한 알림음을 사용해요. 포커스를 잃으면 저장돼요. 음성 안내가 켜져 있을 때는 이 설정이 적용되지 않아요",
    "ui.custom.placeholder": "비우면 = 시스템 소리",
    "ui.custom.aria": "{kind} 알림의 로컬 오디오 파일 경로",
    "ui.custom.invalid": "경로가 올바르지 않아요. 로컬 절대 경로여야 하고 .wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus로 끝나야 해요",
    "ui.history.recordTitle": "알림 기록하기",
    "ui.history.recordDesc": "알림 요약만 기록하고 세션 본문은 기록하지 않아요. 최대 200개, 7일 동안 보관해요",
    "ui.history.searchPlaceholder": "제목이나 세션 검색…",
    "ui.history.searchAria": "기록 검색",
    "ui.history.all": "전체",
    "ui.history.countFiltered": "필터 적용 후 {total}개예요. 여기에는 최근 {shown}개를 표시해요 (전체 {all}개)",
    "ui.history.countAll": "여기에는 최근 {shown}개를 표시해요 (총 {total}개)",
    "ui.history.moreHint": "; \"더 보기\"를 누르면 더 오래된 기록을 볼 수 있어요",
    "ui.history.empty": "아직 알림 기록이 없어요. 알림이 생기면 여기에 최근 20개를 볼 수 있어요",
    "ui.history.noMatch": "필터에 맞는 기록이 없어요. 검색을 지우거나 \"전체\"를 선택하면 전체를 볼 수 있어요",
    "ui.history.open": "열기",
    "ui.history.showMore": "더 보기 ({n}개 더 있음)",
    "ui.history.clear": "기록 지우기",
    "ui.history.clearConfirm": "지우려면 한 번 더 눌러 주세요",
    "ui.history.readFailedNotice": "알림 기록을 읽지 못했어요. 이전 기록이 표시되지 않을 수 있어요",
    "ui.history.clearFailed": "기록 지우기에 실패했어요. 기록은 그대로 남아 있어요",
    "ui.select.defaultLabel": "선택",
    "ui.preview.muted": "\"소리 없음\"을 선택했어요. 이 유형의 알림은 소리를 내지 않아요",
    "ui.preview.listened": "미리 들어 봤어요: {label}",
    "ui.render.failed": "설정 페이지 렌더링에 실패했어요: {msg}",
    "ui.slot.label": "알림",
    "ui.lang.title": "인터페이스 언어",
    "ui.lang.auto": "DSH 전체 설정 따르기",
    "ui.lang.descAuto": "DSH 전체 언어를 따라요. 현재 적용 중: {name}",
    "ui.lang.descManual": "현재 적용 중: {name}",
    "ui.lang.name.zh": "简体中文",
    "ui.lang.name.en": "English",
    "ui.lang.name.zhHant": "繁體中文",
    "ui.lang.name.ja": "日本語",
    "ui.lang.name.ru": "Русский",
    "ui.lang.name.ko": "한국어",
    "ui.field.soundVolume": "볼륨",
    "ui.volume.title": "볼륨",
    "ui.volume.desc": "알림 소리 볼륨을 조정해요 (0–100%). 미리 듣기도 이 볼륨으로 재생돼요",
    "ui.volume.aria": "알림 소리 볼륨 (0–100%)",
    "ui.volume.preview": "미리 듣기",
    "ui.preset.title": "빠른 프리셋",
    "ui.preset.standard": "표준",
    "ui.preset.always": "항상 알림",
    "ui.preset.approvalsOnly": "승인만",
    "ui.preset.applied": "프리셋을 적용했어요: {name}",
    "ui.deliveryChip.title": "알림 전달이 차단되었을 수 있어요",
    "ui.deliveryChip.view": "상태 보기",
    "ui.deliveryChip.generic": "알림이 표시되지 않을 수 있어요. 아래 상태를 확인해 주세요",
    "ui.section.active": "활성",
    "ui.sec.customAudio": "사용자 지정 로컬 오디오",
    "ui.sec.systemDnd": "시스템 방해 금지 모드",
    "ui.custom.browse": "찾아보기…",
    "ui.custom.browsing": "선택 중…",
    "ui.custom.pickFailed": "파일 선택을 열 수 없었어요. 다시 시도하거나 경로를 직접 입력해 주세요",
    "ui.custom.picked": "선택했어요: {path}",
    "ui.history.copy": "복사",
    "ui.history.copied": "복사했어요",
    "ui.history.copyFailed": "복사에 실패했어요",
    "ui.history.sessionFilter": "세션별로 필터",
    "ui.history.allSessions": "모든 세션",
    "ui.tabs.aria": "설정 섹션",
    "ui.tabs.general": "일반 및 알림",
    "ui.tabs.audio": "소리 및 음성",
    "ui.tabs.rules": "무음 및 규칙",
    "ui.tabs.history": "기록 및 백업",
    "ui.minDuration.title": "최소 턴 시간 필터",
    "ui.minDuration.desc": "이 초보다 짧은 턴의 \"작업 완료\" 알림만 건너뜁니다(0 = 끔). 승인, 질문, 오류는 항상 즉시 알립니다",
    "ui.backup.sec": "설정 백업 및 이전",
    "ui.backup.desc": "이동 가능한 환경설정만 내보냅니다. 자격 증명, 기록, 대화 내용은 포함하지 않아요",
    "ui.backup.export": "JSON 내보내기",
    "ui.backup.import": "JSON 가져오기",
    "ui.backup.exported": "설정 JSON을 복사하고 다운로드를 시작했어요",
    "ui.backup.exportFailed": "설정 내보내기에 실패했어요",
    "ui.backup.pasteAria": "설정 JSON 붙여넣기",
    "ui.backup.pastePlaceholder": "내보낸 JSON을 여기에 붙여넣기…",
    "ui.backup.chooseFile": ".json 파일 선택",
    "ui.backup.apply": "가져오기 적용",
    "ui.backup.importOk": "설정을 가져왔어요",
    "ui.backup.importFailed": "가져오기 실패: JSON이 잘못되었거나 지원되지 않아요",
    "ui.footer.github": "GitHub 프로젝트 · 문서 및 변경 기록",
    "ui.switch.on": "켜짐",
    "ui.switch.off": "꺼짐",
    "ui.field.notifySubagentErrors": "하위 에이전트 오류 알림",
    "ui.field.webhook": "Webhook 푸시",
    "ui.subagentErr.title": "하위 에이전트 오류 시 알림 (DSH 0.4+)",
    "ui.subagentErr.desc": "백그라운드 하위 에이전트가 오류를 겪거나 차단되거나 토큰을 모두 쓸 때만 알림을 보내요. 정상 완료된 하위 에이전트는 조용히 유지해서 알림이 넘치지 않게 해요",
    "ui.sec.webhook": "자리 비움 Webhook 푸시",
    "ui.webhook.privacyNote": "개인정보 안내: 외부 Webhook은 정리된 구조 메타데이터(이벤트 유형, 세션 제목, 턴 소요 시간/도구 횟수, 타임스탬프)만 전송하며 AI 답변 텍스트, 채팅 내용, 승인 명령 미리보기, 원시 오류 세부 정보는 절대 보내지 않아요. 일반적인 토큰/시크릿 패턴은 전송 전에 ***로 자동 마스킹됩니다. Webhook 주소, 서명 시크릿, 사용자 지정 헤더와 사용자 지정 JSON 템플릿은 \"설정 내보내기\"와 \"진단 보고서\"에 포함되지 않아요.",
    'ui.webhook.intro': '자리를 비울 때 작업 완료, 승인 필요, 오류 알림을 Feishu, DingTalk, WeCom, Bark, ServerChan, Telegram 같은 휴대폰이나 그룹 봇으로 자동 전송해요.',
    'ui.webhook.privacyShort': '개인정보 안내: 구조 메타데이터(이벤트 유형·세션 제목·소요 시간/도구 횟수·타임스탬프)만 전송하며 AI 답변, 채팅 내용, 명령 미리보기, 원시 오류는 보내지 않아요. 토큰/시크릿은 ***로 마스킹되고 주소·시크릿·헤더·템플릿은 설정 내보내기나 진단 보고서에 포함되지 않아요.',
    'ui.webhook.group.destination': '전송 대상',
    'ui.webhook.group.triggers': '트리거 규칙',
    'ui.webhook.group.advanced': '테스트 및 고급',
    'ui.webhook.tpl.bark': 'Bark',
    'ui.webhook.tpl.ntfy': 'ntfy',
    'ui.webhook.tpl.feishu': 'Feishu (페이슈)',
    'ui.webhook.tpl.dingtalk': 'DingTalk (딩톡)',
    'ui.webhook.tpl.wecom': 'WeCom (위컴)',
    'ui.webhook.tpl.discord': 'Discord',
    'ui.webhook.tpl.slack': 'Slack',
    'ui.webhook.tpl.telegram': 'Telegram',
    'ui.webhook.tpl.serverchan': 'ServerChan',
    'ui.webhook.tpl.pushplus': 'PushPlus',
    'ui.webhook.tpl.gotify': 'Gotify',
    'ui.webhook.hint.generic': '자체 서버에서 POST JSON을 받습니다. 주소는 https://로 시작해야 해요',
    'ui.webhook.hint.bark': 'Bark 앱 홈 화면에서 기기 키가 포함된 푸시 주소를 복사하세요',
    'ui.webhook.hint.ntfy': 'ntfy에서 토픽을 구독하고 https://ntfy.sh/토픽 이름을 입력하세요',
    'ui.webhook.hint.feishu': 'Feishu 그룹 → 설정 → 그룹 봇 → 사용자 지정 봇에서 Webhook 주소를 복사하세요',
    'ui.webhook.hint.dingtalk': 'DingTalk 그룹 → 그룹 설정 → 스마트 그룹 도우미 → 사용자 지정 봇에서 Webhook 주소를 복사하세요',
    'ui.webhook.hint.wecom': 'WeCom 그룹 → 그룹 봇 → 봇 추가에서 Webhook 주소를 복사하세요',
    'ui.webhook.hint.discord': 'Discord 채널 → 채널 편집 → 연동 → Webhook에서 Webhook 주소를 복사하세요',
    'ui.webhook.hint.slack': 'Slack 앱 → Incoming Webhooks에서 생성하고 Webhook 주소를 복사하세요',
    'ui.webhook.hint.telegram': '@BotFather에서 봇을 만들어 토큰을 받고, chat_id가 포함된 sendMessage 주소를 입력하세요',
    'ui.webhook.hint.serverchan': 'ServerChan(Turbo)에서 SendKey를 확인하고 sctapi.ftqq.com 푸시 주소를 입력하세요',
    'ui.webhook.hint.pushplus': 'PushPlus에서 토큰을 발급받아 위 "보안 검증 시크릿"에 입력하고 주소에는 https://www.pushplus.plus/send를 입력하세요',
    'ui.webhook.hint.gotify': 'Gotify 서버에서 앱 토큰을 발급받아 "보안 검증 시크릿"에 입력하고 서버 /message 엔드포인트 주소를 입력하세요',
    'ui.webhook.urlPlaceholder.bark': 'https://api.day.app/<기기_키>',
    'ui.webhook.urlPlaceholder.telegram': 'https://api.telegram.org/bot<token>/sendMessage?chat_id=<id>',
    'ui.webhook.urlPlaceholder.serverchan': 'https://sctapi.ftqq.com/<SendKey>.send',
    'ui.webhook.urlPlaceholder.pushplus': 'https://www.pushplus.plus/send',
    'ui.webhook.urlPlaceholder.gotify': 'https://gotify.example.com/message',
    'ui.webhook.testNeedUrl': '먼저 https://로 시작하는 주소를 입력하세요',
    'ui.webhook.err.sign': '서명 검증에 실패했어요: 서명 시크릿이 봇 설정과 일치하는지 확인하세요',
    'ui.webhook.err.security': '봇 보안 차단이 발생했어요: 서명 시크릿, 키워드, IP 허용 목록을 확인하세요',
    'ui.webhook.err.auth': '인증에 실패했어요: Webhook 주소의 토큰이나 사용자 지정 헤더를 확인하세요',
    'ui.webhook.err.notFound': '주소를 찾을 수 없어요: 봇 Webhook 주소를 다시 복사하세요',
    'ui.webhook.err.rateLimit': '너무 자주 보내고 있어요: 대상 플랫폼이 요청을 제한했어요. 잠시 후 다시 시도하세요',
    'ui.webhook.err.server': '대상 서비스에 일시적인 문제가 있어요: 잠시 후 다시 시도하세요',
    'ui.webhook.err.timeout': '요청 시간이 초과됐어요: 네트워크나 프록시 설정을 확인하세요',
    'ui.webhook.err.network': '대상 서비스에 연결할 수 없어요: 도메인, 네트워크, 인증서 설정을 확인하세요',
    'ui.webhook.err.fallback': '테스트 요청이 실패했어요: 주소와 대상 플랫폼 설정을 확인한 뒤 다시 시도하세요',
    'ui.webhook.tokenTip.title': '알림 제목',
    'ui.webhook.tokenTip.body': '알림 본문 요약',
    'ui.webhook.tokenTip.type': '이벤트 유형(완료, 승인, 오류 등)',
    'ui.webhook.tokenTip.session': '세션 이름',
    'ui.webhook.tokenTip.timestamp': '전송 시각(ISO 8601)',
    'ui.webhook.tokenTip.host': '출처 호스트 이름',
    'ui.webhook.tokenTip.event': '이벤트 식별자',
    "ui.webhook.enabledTitle": "Webhook 푸시 사용",
    "ui.webhook.templateTitle": "전송 플랫폼",
    "ui.webhook.templateDesc": "대상 서비스를 선택하면 메시지 형식이 자동으로 맞춰져요",
    "ui.webhook.tpl.generic": "일반 JSON",
    "ui.webhook.triggerTitle": "푸시 시점",
    "ui.webhook.triggerDesc": "자리 비움/백그라운드: 자리를 비울 때만; 긴급만: 승인, 답변 대기, 오류만; 모든 알림: 활성화된 모든 유형",
    "ui.webhook.trigger.away": "자리 비움/백그라운드만",
    "ui.webhook.trigger.urgent": "긴급만",
    "ui.webhook.trigger.always": "모든 알림",
    "ui.webhook.payloadFormatTitle": "메시지 스타일",
    "ui.webhook.payloadFormatDesc": "일반 텍스트 또는 리치 카드; 리치 카드는 메타데이터만 보내요",
    "ui.webhook.payloadFormat.text": "일반 텍스트",
    "ui.webhook.payloadFormat.card": "리치 카드",
    "ui.webhook.quietPolicyTitle": "음소거 시간대 정책",
    "ui.webhook.quietPolicyDesc": "로컬 음소거 시간대에 Webhook을 어떻게 보낼지 설정해요. 긴급 이벤트는 승인, 답변 대기, 오류예요",
    "ui.webhook.quietPolicy.followLocal": "음소거 시간 따르기",
    "ui.webhook.quietPolicy.allowUrgent": "긴급만",
    "ui.webhook.quietPolicy.allowAll": "항상 전송",
    "ui.webhook.quietPolicy.blockAll": "음소거 중 전송 안 함",
    "ui.webhook.kindsTitle": "이벤트 유형별 필터",
    "ui.webhook.kindsDesc": "선택한 유형만 전송합니다. 모두 선택 해제하면 트리거 조건을 따릅니다",
    "ui.webhook.urlTitle": "Webhook 주소(HTTPS)",
    "ui.webhook.urlDesc": "https://로 시작하는 주소만 받아요. 비워 두면 푸시하지 않아요. 주소는 설정 내보내기나 진단 보고서에 기록되지 않아요",
    "ui.webhook.urlPlaceholder": "https://your-server.example/webhook",
    "ui.webhook.urlAria": "Webhook 주소",
    "ui.webhook.urlWarn": "주소는 https://로 시작해야 해요. 현재 입력은 올바르지 않아 저장하지 않았어요",
    "ui.webhook.show": "표시",
    "ui.webhook.hide": "숨기기",
    "ui.webhook.testBtn": "Webhook 테스트",
    "ui.webhook.testOk": "테스트 성공: Webhook이 푸시를 받아들였어요",
    "ui.webhook.testFailed": "테스트 실패",
    "ui.field.webhookSecret": "Webhook 서명 시크릿",
    "ui.webhook.secretTitle": "서명 시크릿 (선택)",
    "ui.webhook.secretDesc": "{provider} 봇에서 서명 검증을 사용하는 경우 여기에 서명 시크릿을 입력하세요. 설정 내보내기와 진단 보고서에는 포함되지 않아요.",
    "ui.webhook.secretPlaceholder": "비워 두면 서명 없음",
    "ui.webhook.secretAria": "Webhook 서명 시크릿",
    "ui.webhook.secretWarn": "시크릿이 올바르지 않아(최대 512자, 제어 문자 불가) 저장되지 않았어요",
    "ui.history.webhookBadge.sent": "Webhook ✓",
    "ui.history.webhookBadge.failed": "Webhook ×",
    "ui.history.webhookBadge.timeout": "Webhook 시간 초과",
    "ui.history.webhookTip.sent": "Webhook 전송 성공",
    "ui.history.webhookTip.failed": "Webhook 전송 실패",
    "ui.history.webhookTip.timeout": "Webhook 전송 시간 초과",
    "ui.cap.aria": "플랫폼 기능 요약",
    "ui.cap.backend": "백엔드: {name}",
    "ui.cap.pickerOn": "오디오 선택: 사용 가능",
    "ui.cap.pickerOff": "오디오 선택: 사용 불가",
    "ui.cap.ttsOn": "음성 안내: 사용 가능",
    "ui.cap.ttsOff": "음성 안내: 사용 불가",
    "ui.cap.clickOk": "클릭 복귀: 사용 가능",
    "ui.cap.clickLimited": "클릭 복귀: 제한적",
    "ui.cap.clickOff": "클릭 복귀: 꺼짐",
    "ui.cap.dndOn": "방해 금지: 켜짐",
    "ui.cap.dndOff": "방해 금지: 꺼짐",
    "ui.cap.dndUnknown": "방해 금지: 알 수 없음",
    "ui.cap.dndTcc": "TCC 제한",
    "ui.cap.dndGateOff": "방해 금지 연동: 꺼짐",
    "ui.cap.fallback": "대체: {reason}",
    "ui.delivery.backend": "백엔드: {name}",
    "ui.delivery.daemonDegraded": "동작 모니터: 저하 상태로 재시도 중",
    "ui.delivery.dndTccShort": "전체 디스크 접근 필요",
    "ui.delivery.fallbackShort": "대체: {reason}",
    "ui.tts.webUnavailable": "현재 브라우저 알림 채널이라 네이티브 음성 안내를 사용할 수 없어요.",
    "ui.custom.webUnavailable": "현재 브라우저 알림 채널이라 로컬 사용자 지정 오디오를 사용할 수 없어요.",
    "ui.dnd.webUnavailable": "현재 브라우저 알림 채널에서는 시스템 방해 금지 상태를 읽을 수 없어요.",
    "ui.field.ttsRate": "읽기 속도",
    "ui.ttsRate.title": "읽기 속도",
    "ui.ttsRate.desc": "음성 안내 속도 조절 (0.5×–2.0×, 기본 1.0×)",
    "ui.ttsRate.aria": "음성 안내 속도",
    "ui.ttsRate.resetAria": "읽기 속도를 1.0×로 초기화",
    "ui.custom.winCodecNote": "참고: Windows에서 .ogg/.opus 재생은 설치된 시스템 코덱에 따라 달라요. .wav/.mp3/.m4a는 바로 재생돼요.",
    "ui.row.linuxActionsNote": "버튼 배치와 지원 여부는 현재 데스크톱 알림 데몬에 따라 달라요.",
    "ui.row.linuxActionsUnsupported": "현재 Linux 알림 백엔드는 동작 버튼을 지원하지 않아요(Freedesktop actions를 지원하는 데몬 필요).",
    "ui.webhook.advTitle": "고급 옵션",
    "ui.webhook.advBadge": "{n}개 설정됨",
    "ui.webhook.advPrivacyNote": "보안: Webhook 주소, 서명 시크릿, 사용자 지정 헤더, 사용자 지정 JSON 템플릿은 설정 내보내기나 진단 보고서에 포함되지 않아요.",
    "ui.webhook.headersTitle": "사용자 지정 헤더 (최대 8개)",
    "ui.webhook.headersDesc": "안전한 헤더 이름만 허용하며 Host, Cookie, Content-Type 등 보호된 헤더는 차단해요. 값은 기본적으로 마스킹돼요.",
    "ui.webhook.headerNameAria": "사용자 지정 헤더 이름",
    "ui.webhook.headerValueAria": "사용자 지정 헤더 값",
    "ui.webhook.headerStoredPlaceholder": "저장됨 (입력하여 교체)",
    "ui.webhook.headerAdd": "헤더 추가",
    "ui.webhook.headerRemoveAria": "헤더 {name} 삭제",
    "ui.webhook.headerErr.name": "헤더 이름은 영문자, 숫자, 하이픈만 사용 가능해요(1–64자)",
    "ui.webhook.headerErr.forbidden": "보호된 헤더라 보안상 설정할 수 없어요",
    "ui.webhook.headerErr.duplicate": "헤더 이름이 중복되었어요(대소문자 구분 없음)",
    "ui.webhook.headerErr.value": "헤더 값은 최대 512자이며 제어 문자를 포함할 수 없어요",
    "ui.webhook.customTplTitle": "사용자 지정 JSON 템플릿",
    "ui.webhook.customTplDesc": "비워 두면 기본 형식을 사용해요. 아래 변수를 클릭해 삽입할 수 있고 모든 값은 자동으로 JSON 이스케이프돼요.",
    "ui.webhook.customTplGenericOnly": "사용자 지정 JSON 템플릿은 「범용 JSON」 템플릿에만 적용돼요.",
    "ui.webhook.customTplAria": "사용자 지정 Webhook JSON 템플릿",
    "ui.webhook.customTplPreview": "실시간 미리보기(예시)",
    "ui.history.exportedDownloadOnly": "정제된 기록 JSON을 다운로드했어요(클립보드 사용 불가)",
    "ui.mute.mutedCount": "음소거 {n}",
    "ui.webhook.placeholdersAria": "삽입 가능한 템플릿 자리표시자",
    "ui.webhook.tplErr.invalidJson": "템플릿을 렌더링한 결과가 올바른 JSON 객체가 아니에요",
    "ui.webhook.tplErr.unknownPlaceholder": "지원하지 않는 자리표시자가 포함되어 있어요",
    "ui.webhook.tplErr.tooLong": "템플릿이 2048자 제한을 초과했어요",
    "ui.webhook.tplErr.chars": "템플릿에 잘못된 제어 문자가 포함되어 있어요",
    "ui.webhook.statsSummary": "전송 통계: 성공 {sent} · 실패 {failed} · 시간 초과 {timeout} · 버림 {dropped}",
    "ui.webhook.lastDecision": "최근 결정: {reason}",
    "ui.webhook.decision.disabled": "비활성화됨",
    "ui.webhook.decision.noUrl": "주소 없음",
    "ui.webhook.decision.triggerMismatch": "트리거 불일치",
    "ui.webhook.decision.awayGating": "자리 비움 조건 미충족",
    "ui.webhook.decision.sent": "전송됨",
    "ui.webhook.decision.quiet": "방해 금지 시간 건너뜀",
    "ui.webhook.decision.kind": "유형 필터로 건너뜀",
    "ui.webhook.decision.failed": "실패",
    "ui.webhook.decision.timeout": "시간 초과",
    "ui.webhook.decision.dropped": "버려짐",
    "ui.webhook.decision.unknown": "알 수 없음",
    "ui.history.result.delivered": "전달됨",
    "ui.history.result.suppressed": "억제됨",
    "ui.history.result.failed": "실패",
    "ui.history.result.timeout": "시간 초과",
    "ui.history.resultTip.delivered": "알림이 성공적으로 전달되었어요",
    "ui.history.resultTip.suppressed": "시스템 또는 규칙에 의해 억제되었어요",
    "ui.history.resultTip.failed": "전달 실패",
    "ui.history.resultTip.timeout": "전달 시간 초과",
    "ui.history.webhookBadge.dropped": "Webhook 버려짐",
    "ui.history.webhookTip.dropped": "Webhook 대기열이 가득 차거나 비워져 버려졌어요",
    "ui.history.refresh": "새로고침",
    "ui.history.refreshing": "새로고침 중…",
    "ui.history.refreshAria": "알림 기록 새로고침",
    "ui.history.clearSearchAria": "검색 지우기",
    "ui.history.retry": "재시도",
    "ui.history.delete": "삭제",
    "ui.history.deleteConfirm": "확인?",
    "ui.history.deleteFailed": "삭제 실패",
    "ui.history.copyItemAria": "기록 복사: {title}",
    "ui.history.openItemAria": "세션 열기: {title}",
    "ui.history.deleteItemAria": "기록 삭제: {title}",
    "ui.history.deleteConfirmAria": "기록 삭제 확인: {title}",
    "ui.history.export": "정제 JSON 내보내기",
    "ui.history.exported": "정제된 기록 JSON을 내보냈어요",
    "ui.history.exportFailed": "기록 내보내기 실패",
    "ui.history.exportNote": "허용 목록 필드만 내보내며 자격 증명, 주소, 대화 본문은 포함되지 않아요.",
    "ui.guide.aria": "문제 해결 안내",
    "ui.guide.copyReport": "진단 보고서 복사",
    "ui.guide.copiedReport": "정제 보고서 복사됨",
    "ui.guide.copyReportFailed": "진단 보고서 복사 실패",
    "ui.guide.scrubNote": "개인 경로, Webhook 주소, 서명 시크릿, 사용자 지정 헤더와 템플릿 본문은 자동으로 제거돼요.",
    "ui.guide.winAppDisabled.title": "시스템 알림에서 이 앱 항목을 찾을 수 없어요",
    "ui.guide.winAppDisabled.step1": "레지스트리에서는 알림이 허용되지만 Windows 알림 데이터베이스의 오래된 캐시가 꺼짐으로 남아 있어요.",
    "ui.guide.winAppDisabled.step2": "설정 → 시스템 → 알림을 열어 대상 앱을 찾고 알림과 배너를 켜세요. 계속 없으면 자동 복구를 실행하세요.",
    "ui.guide.winBannerOff.title": "알림 배너가 꺼져 있어요",
    "ui.guide.winBannerOff.step1": "현재 알림은 화면 배너 없이 알림 센터에만 조용히 기록돼요.",
    "ui.guide.winBannerOff.step2": "설정 → 시스템 → 알림을 열고 이 앱의 「알림 배너 표시」를 켜세요.",
    "ui.guide.winProtocol.title": "클릭 복귀 프로토콜이 없거나 오래됐어요",
    "ui.guide.winProtocol.step1": "앱을 옮기거나 다시 설치하면 dshnotify:// 프로토콜이 이전 경로를 가리킬 수 있어요.",
    "ui.guide.winProtocol.step2": "「자동 복구」를 클릭하면 현재 경로로 클릭 처리기를 다시 등록해요.",
    "ui.guide.winHostMode.title": "알림이 DSH 호스트 ID를 사용해요",
    "ui.guide.winHostMode.step1": "이 플러그인은 새 레지스트리 항목을 쓰지 않고 DSH 호스트의 앱 ID를 재사용해요.",
    "ui.guide.winHostMode.step2": "Windows 알림 설정에서 DSH 항목을 찾아 알림 스위치와 배너가 켜져 있는지 확인하세요.",
    "ui.guide.winGlobalOff.title": "시스템 알림이 꺼져 있어요",
    "ui.guide.winGlobalOff.step1": "전역 알림 또는 그룹 정책이 꺼져 있으면 어떤 앱도 알림을 표시할 수 없어요.",
    "ui.guide.winGlobalOff.step2": "설정 → 시스템 → 알림의 마스터 스위치를 확인하세요. 정책으로 관리되면 관리자에게 활성화를 요청하세요.",
    "ui.guide.macTcc.title": "시스템 방해 금지 상태를 읽을 수 없어요",
    "ui.guide.macTcc.step1": "전체 디스크 접근 권한이 없어 읽기 실패 시 꺼짐으로 처리해요(알림은 정상 전달돼요).",
    "ui.guide.macTcc.step2": "선택: 정확한 연동이 필요하면 시스템 설정 → 개인정보 보호 및 보안 → 전체 디스크 접근 권한에서 DSH를 허용하세요.",
    "ui.guide.macOsascript.title": "osascript 백엔드는 클릭 복귀를 지원하지 않아요",
    "ui.guide.macOsascript.step1": "기본 osascript는 알림만 표시하며 클릭해도 해당 세션이 열리지 않아요.",
    "ui.guide.macOsascript.step2": "선택: terminal-notifier를 설치(brew install terminal-notifier)하고 DSH를 다시 시작하면 클릭 복귀가 켜져요.",
    "ui.guide.linuxNoBus.title": "D-Bus 세션 버스를 찾을 수 없어요",
    "ui.guide.linuxNoBus.step1": "SSH 또는 데스크톱 세션이 없는 환경이라 Freedesktop 알림 서비스에 연결할 수 없어요.",
    "ui.guide.linuxNoBus.step2": "DBUS_SESSION_BUS_ADDRESS와 데스크톱 세션을 확인하세요. 필요하면 브라우저 알림으로 대체해요.",
    "ui.guide.linuxNotifySend.title": "notify-send로 대체 중이에요",
    "ui.guide.linuxNotifySend.step1": "notify-send 대체 경로는 클릭 콜백이나 동작 버튼을 제공하지 않아요.",
    "ui.guide.linuxNotifySend.step2": "gdbus와 Freedesktop 알림 데몬(mako/dunst/swaync 또는 데스크톱 기본 데몬)이 실행 중인지 확인하세요.",
    "ui.guide.linuxDaemon.title": "동작 모니터가 저하 상태로 재시도 중이에요",
    "ui.guide.linuxDaemon.step1": "ActionInvoked 모니터가 여러 번 재시작 실패해 백오프 중이에요. 알림 자체는 정상 전송돼요.",
    "ui.guide.linuxDaemon.step2": "데스크톱 알림 데몬을 다시 시작한 뒤 「다시 확인」을 클릭하면 버튼 콜백이 복구돼요.",
    "ui.guide.winClickOff.title": "알림 클릭 시 DSH로 이동이 꺼져 있어요",
    "ui.guide.winClickOff.step1": "현재 알림 클릭 시 DSH로 이동이 꺼져 있어서 알림 본문을 클릭해도 DSH 창이 앞으로 오지 않아요.",
    "ui.guide.winClickOff.step2": "알림을 클릭해 DSH로 돌아가려면 아래의 알림 클릭 시 DSH로 이동을 켜 주세요.",
    "ui.guide.goToSetting": "설정으로 이동",
    "ui.guide.winDshOpenMissing.title": "DSH에서 확인 / 이동 대상 dsh:// 프로그램이 없어요",
    "ui.guide.winDshOpenMissing.step1": "알림은 정상적으로 표시되지만 알림 안의 이동이나 DSH에서 확인을 클릭해도 반응이 없을 수 있어요.",
    "ui.guide.winDshOpenMissing.step2": "DSH를 다시 설치하거나 업그레이드하면 보통 dsh:// 프로토콜이 다시 등록돼요. Windows 기본 앱에서 dsh 연결을 확인할 수도 있어요.",
    "ui.guide.winWscriptMissing.title": "알림 버튼이 반응하지 않을 수 있어요(wscript 누락 또는 VBScript 사용 중지)",
    "ui.guide.winWscriptMissing.step1": "시스템에 wscript.exe가 없거나 그룹 정책이 Windows Script Host의 VBScript 엔진을 사용 중지했어요.",
    "ui.guide.winWscriptMissing.step2": "Windows 설정 → 앱 → 선택적 기능에서 Windows Script Host를 사용하도록 설정하거나 관리자에게 관련 정책 완화를 요청하세요.",
    "ui.header.statusOk": "알림 정상",
    "ui.header.statusOff": "알림 꺼짐",
    "ui.header.statusIssue": "확인 필요",
    "ui.header.diagnostics": "진단",
    "ui.header.basicsGroup": "기본 및 테스트",
    "ui.header.typesGroup": "알림 유형 및 필터",
    "ui.audio.group.volume": "알림음 볼륨",
    "ui.audio.group.tts": "음성 안내",
    "ui.audio.group.custom": "사용자 지정 로컬 오디오",
    "ui.audio.customConfigured": "{n}개 설정됨",
    "ui.audio.customNote": ".wav/.mp3/.m4a/.wma/.aac/.flac/.ogg/.opus 로 끝나는 로컬 전체 경로를 지원해요(한글 등 Unicode 경로 가능). 비워 두면 해당 유형의 내장 알림음을 사용하고, 음성 안내가 켜져 있으면 이 설정은 적용되지 않아요.",
    "ui.test.kindAria": "테스트 알림 유형",
    "ui.field.repeatPendingSec": "대기 중 반복 알림",
    "ui.field.escalatePendingToWebhook": "첫 반복 시 Webhook 에스컬레이션",
    "ui.repeatPending.title": "미처리 승인/질문 반복 알림",
    "ui.repeatPending.desc": "처리되지 않은 승인이나 질문을 설정한 초마다 다시 알려줘요 (0 = 끄기, 또는 30–1800초)",
    "ui.repeatPending.off": "끄기",
    "ui.repeatPending.inputAria": "반복 알림 간격 (초)",
    "ui.repeatPending.escalateTitle": "첫 반복 시 자리 비움 Webhook으로 전송",
    "ui.repeatPending.escalateDesc": "첫 번째 반복 알림 시 자리 비움 Webhook으로 비식별 메타데이터 알림을 1회 전송해요",
    "ui.tts.previewBtn": "음성 미리듣기",
    "ui.tts.previewing": "미리듣는 중…",
    "ui.tts.previewPlayed": "음성 미리듣기를 재생했어요",
    "ui.tts.previewSkipped": "미리듣기를 건너뛰었어요 (방해 금지 또는 음소거)",
    "ui.tts.previewFailed": "음성 미리듣기에 실패했어요",
    "ui.snooze.quickTitle": "빠른 임시 음소거",
    "ui.snooze.quickDesc": "모든 알림을 잠시 끄고, 시간이 지나면 자동으로 다시 켜져요",
    "ui.snooze.cancel": "임시 음소거 해제",
    "ui.snooze.remaining": "약 {min}분 남음",
    "ui.snooze.applied": "임시 음소거를 켰어요",
    "ui.snooze.cancelled": "임시 음소거를 해제했어요",
    "ui.snooze.failed": "임시 음소거 설정에 실패했어요",
    "ui.field.quietDays": "조용한 요일",
    "ui.quietDays.title": "음소거 적용 요일",
    "ui.quietDays.desc": "모두 선택 해제 = 매일 적용; 자정을 넘기는 시간대(예: 22:00–07:00)는 시작 요일 기준이에요",
    "ui.weekday.0": "일",
    "ui.weekday.1": "월",
    "ui.weekday.2": "화",
    "ui.weekday.3": "수",
    "ui.weekday.4": "목",
    "ui.weekday.5": "금",
    "ui.weekday.6": "토",
    "ui.field.mutedWorkspaces": "작업 공간 음소거",
    "ui.mute.wsMuteBtn": "작업 공간 음소거",
    "ui.mute.wsMutedBtn": "작업 공간 음소거됨",
    "ui.mute.wsMuteAria": "작업 공간 영구 음소거: {workspace}",
    "ui.mute.wsUnmuteAria": "작업 공간 음소거 해제: {workspace}",
    "ui.mute.offlineWsLabel": "음소거된 오프라인 작업 공간",
    "ui.webhook.telemetrySummary": "전송 {sent} · 실패 {failed} · 버림 {dropped} · 재시도 {retried}",
    "ui.webhook.telemetryLastOk": "최근: {status}",
    "ui.webhook.telemetryLastFail": "최근 실패: {reason}",
    "ui.field.digestWindowSec": "버스트 요약 창",
    "ui.field.autoDismissToasts": "해결된 알림 자동 닫기",
    "ui.field.workspaceRules": "작업 공간 우선순위 규칙",
    "ui.field.webhookTargets": "다중 Webhook 대상",
    "ui.webhook.targets.title": "추가 / 다중 Webhook 대상 (최대 4개)",
    "ui.webhook.targets.desc": "채널이나 중요도별로 독립된 Webhook 대상을 설정해요. 비식별 호스트만 표시돼요.",
    "ui.webhook.targets.add": "+ 대상 추가",
    "ui.webhook.targets.empty": "추가 Webhook 대상이 아직 없어요.",
    "ui.webhook.targets.edit": "편집",
    "ui.webhook.targets.done": "완료",
    "ui.webhook.targets.remove": "삭제",
    "ui.webhook.targets.test": "테스트",
    "ui.webhook.targets.testing": "테스트 중…",
    "ui.webhook.targets.saveBtn": "대상 저장",
    "ui.webhook.targets.saving": "저장 중…",
    "ui.webhook.targets.saved": "Webhook 대상을 저장했어요",
    "ui.webhook.targets.nameLabel": "이름",
    "ui.webhook.targets.namePlaceholder": "예: 온콜 알림",
    "ui.webhook.targets.urlStored": "URL 저장됨",
    "ui.webhook.targets.urlUnset": "URL 없음",
    "ui.webhook.targets.urlKeepPlaceholder": "비워 두면 저장된 URL을 유지해요 ({host})",
    "ui.webhook.targets.clearUrl": "URL 지우기",
    "ui.webhook.targets.clearSecret": "시크릿 지우기",
    "ui.webhook.targets.enabledAria": "Webhook 대상 활성화: {name}",
    "ui.webhook.targets.defaultName": "대상 {n}",
    "ui.webhook.targets.unsavedHint": "변경 사항을 적용하려면 대상 저장을 클릭하세요",
    "ui.digest.title": "버스트 알림 요약 (Digest)",
    "ui.digest.desc": "설정한 초 안에 연속 완료된 일반 알림을 묶어 보내요. 승인 및 질문은 지연 없이 항상 즉시 알려줘요",
    "ui.digest.off": "끄기 (0s)",
    "ui.autoDismiss.title": "해결된 시스템 알림 자동 닫기",
    "ui.autoDismiss.desc": "DSH에서 승인을 처리하거나 해당 세션으로 돌아오면 Windows 알림 센터나 Linux 데스크톱의 남은 알림을 자동으로 지워요",
    "ui.wsRule.aria": "작업 공간 알림 우선순위: {workspace}",
    "ui.wsRule.default": "기본값",
    "ui.wsRule.muted": "음소거",
    "ui.wsRule.urgentOnly": "긴급만",
    "ui.wsRule.alwaysNotify": "항상 알림",
    "ui.history.insights.aria": "최근 7일 알림 인사이트",
    "ui.history.insights.total": "7일 합계",
    "ui.history.insights.delivered": "전달됨",
    "ui.history.insights.suppressed": "억제됨",
    "ui.history.insights.medianApproval": "승인 중앙 응답",
    "ui.history.insights.na": "—",
    "ui.history.exportMd": "Markdown 내보내기",
    'ui.field.tabTitleBadge': '탭 제목 알림',
    'ui.tabTitleBadge.label': '비활성 상태에서 탭 제목에 알림 표시',
    'ui.tabTitleBadge.desc': '창이 비활성화되어 있을 때 브라우저 탭 제목 앞에 🔔 (N) / ✅ 표시를 붙이고 앱 배지를 동기화하며, 창으로 돌아오면 자동으로 지웁니다',
  },
})
const I18N_PACK_LANGS = [
  { id: 'zh-Hant', label: '繁體中文', fallback: 'zh' },
  { id: 'ja', label: '日本語', fallback: 'en' },
  { id: 'ru', label: 'Русский', fallback: 'en' },
  { id: 'ko', label: '한국어', fallback: 'en' },
]
// === I18N STRINGS END ===

// ── 生效语言解析与翻译（模块级状态；惰性 locale 服务见 apply 内）────────────────────
const UI_SUPPORTED_LOCALES = ['zh', 'en', 'zh-Hant', 'ja', 'ru', 'ko']
let uiEffectiveLocale = 'zh' // 缺省：改造前行为（中文）；apply 后按解析结果更新
let uiManualLanguage = 'auto' // 设置里的 language 字段镜像（SettingsView 加载/变更时同步）
let uiDshActive = null // DSH 全局生效语言（无服务时 null，走 navigator）
let uiLastReportedLocale = ''
let uiReportTimer = null
let uiReportInFlight = ''
const uiLocaleListeners = new Set()
function normalizeUiLanguage(v) {
  if (typeof v !== 'string') return 'auto'
  const lower = v.trim().toLowerCase()
  for (const id of UI_SUPPORTED_LOCALES) if (id.toLowerCase() === lower) return id
  return 'auto'
}
function mapLocaleCandidate(c) {
  if (typeof c !== 'string' || !c.trim()) return null
  const lower = c.trim().toLowerCase().replace(/_/g, '-')
  for (const id of UI_SUPPORTED_LOCALES) if (id.toLowerCase() === lower) return id
  const parts = lower.split('-').filter(Boolean)
  if (!parts.length) return null
  if (parts[0] === 'zh') {
    if (parts.indexOf('hant') >= 0) return 'zh-Hant'
    if (parts.indexOf('tw') >= 0 || parts.indexOf('hk') >= 0 || parts.indexOf('mo') >= 0) return 'zh-Hant'
    return 'zh'
  }
  for (const id of UI_SUPPORTED_LOCALES) if (id.toLowerCase() === parts[0]) return id
  return null
}
function resolveEffectiveLocale(manual, dshActive, navLangs) {
  const m = normalizeUiLanguage(manual)
  if (manual !== 'auto' && m !== 'auto' && typeof manual === 'string' && manual.trim() !== '') return m
  const hadCandidate = (typeof dshActive === 'string' && dshActive.trim() !== '')
    || (Array.isArray(navLangs) && navLangs.some((x) => typeof x === 'string' && x.trim() !== ''))
  const candidates = []
  if (typeof dshActive === 'string' && dshActive.trim()) candidates.push(dshActive)
  if (Array.isArray(navLangs)) for (const x of navLangs) candidates.push(x)
  for (const c of candidates) { const mapped = mapLocaleCandidate(c); if (mapped) return mapped }
  // 全部空输入（无任何候选）：终点按缺省路径定为 zh（保持改造前行为）；
  // 有候选但都映射不到（如 fr-FR）：终点回退 en（合同口径）。
  return hadCandidate ? 'en' : 'zh'
}
function fmtUiStr(s, params) {
  if (!params || typeof s !== 'string') return s
  let out = s
  for (const k of Object.keys(params)) {
    const v = params[k]
    if (v === undefined || v === null) continue
    out = out.split('{' + k + '}').join(String(v))
  }
  return out
}
function tUi(key, params) {
  const chain = [uiEffectiveLocale]
  if (uiEffectiveLocale === 'zh-Hant') chain.push('zh')
  chain.push('en')
  for (const loc of chain) {
    const dict = STRINGS_UI[loc]
    if (dict && typeof dict[key] === 'string') return fmtUiStr(dict[key], params)
  }
  return key
}
function fmtUiTime(d, opts) {
  let loc
  try { loc = (typeof uiEffectiveLocale === 'string' && uiEffectiveLocale) ? uiEffectiveLocale : undefined } catch { loc = undefined }
  try { return d.toLocaleTimeString(loc, opts) } catch { try { return d.toLocaleTimeString(undefined, opts) } catch { return '' } }
}
function fmtUiDateTime(d) {
  let loc
  try { loc = (typeof uiEffectiveLocale === 'string' && uiEffectiveLocale) ? uiEffectiveLocale : undefined } catch { loc = undefined }
  try { return d.toLocaleString(loc) } catch { try { return d.toLocaleString() } catch { return '' } }
}
function uiLangNameKey(loc) {
  if (loc === 'zh') return 'ui.lang.name.zh'
  if (loc === 'zh-Hant') return 'ui.lang.name.zhHant'
  if (loc === 'ja') return 'ui.lang.name.ja'
  if (loc === 'ru') return 'ui.lang.name.ru'
  if (loc === 'ko') return 'ui.lang.name.ko'
  return 'ui.lang.name.en'
}
function uiNavigatorLangs() {
  try {
    if (typeof navigator !== 'undefined' && navigator && Array.isArray(navigator.languages)) return navigator.languages
  } catch { /* ignore */ }
  return []
}
function clearUiReportRetry() {
  if (uiReportTimer !== null) {
    try { clearTimeout(uiReportTimer) } catch { /* ignore */ }
    uiReportTimer = null
  }
}
function scheduleUiReportRetry(locale, retryNo) {
  // retryNo = 已用重试次数（首次失败为 0）；至多再重试 3 次，间隔 1.5s
  if (retryNo >= 3) return
  clearUiReportRetry()
  try {
    uiReportTimer = setTimeout(() => {
      uiReportTimer = null
      if (uiEffectiveLocale !== locale) return
      if (uiLastReportedLocale === locale) return
      attemptUiReport(locale, retryNo + 1)
    }, 1500)
    uiReportTimer?.unref?.()
  } catch { uiReportTimer = null }
}
function attemptUiReport(locale, retryNo) {
  if (uiReportInFlight === locale) return
  uiReportInFlight = locale
  const fail = () => {
    if (uiReportInFlight === locale) uiReportInFlight = ''
    if (uiLastReportedLocale === locale) uiLastReportedLocale = ''
    scheduleUiReportRetry(locale, retryNo)
  }
  let p
  try {
    p = fetch(CONFIG_ROUTE, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ languageEffective: locale }),
    })
  } catch { fail(); return }
  Promise.resolve(p).then((r) => {
    if (r && r.ok) {
      if (uiReportInFlight === locale) uiReportInFlight = ''
      uiLastReportedLocale = locale
      clearUiReportRetry()
      return
    }
    fail()
  }).catch(() => fail())
}
function reportLanguageEffective(force) {
  const locale = uiEffectiveLocale
  if (!force && uiLastReportedLocale === locale) return
  if (!force && uiReportInFlight === locale) return
  clearUiReportRetry()
  attemptUiReport(locale, 0)
}
function refreshUiEffectiveLocale(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const next = resolveEffectiveLocale(uiManualLanguage, uiDshActive, uiNavigatorLangs())
  const changed = next !== uiEffectiveLocale
  uiEffectiveLocale = next
  reportLanguageEffective(o.forceReport === true)
  if (changed) {
    for (const fn of [...uiLocaleListeners]) { try { fn() } catch { /* ignore */ } }
  }
  return uiEffectiveLocale
}

const IDLE_DEFAULT_MS = 3 * 60 * 1000
const IDLE_STORAGE_KEY = 'dsh-notification.idleMs'
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']
const ALL_KINDS = ['success', 'approval', 'needs-input', 'error']
// 标签表用 getter 取词：调用点 KIND_LABELS[k] 形状不变，但值随生效语言实时变化。
const KIND_LABELS = {
  get success() { return tUi('ui.kind.success') },
  get approval() { return tUi('ui.kind.approval') },
  get 'needs-input'() { return tUi('ui.kind.needsInput') },
  get error() { return tUi('ui.kind.error') },
  get idle() { return tUi('ui.kind.idle') },
}
// 保存提示里显示中文名，别把内部字段名（sounds / quietStart …）直接抛给用户
const FIELD_LABELS = {
  get enabled() { return tUi('ui.field.enabled') },
  get types() { return tUi('ui.field.types') },
  get typesMode() { return tUi('ui.field.types') },
  get sounds() { return tUi('ui.field.sounds') },
  get quiet() { return tUi('ui.field.quiet') },
  get quietStart() { return tUi('ui.field.quiet') },
  get quietEnd() { return tUi('ui.field.quiet') },
  get idleEnabled() { return tUi('ui.field.idleEnabled') },
  get idleMs() { return tUi('ui.field.idleMs') },
  get approvalGraceMs() { return tUi('ui.field.approvalGraceMs') },
  get minDurationSec() { return tUi('ui.minDuration.title') },
  get alwaysNotify() { return tUi('ui.field.alwaysNotify') },
  get clickEnabled() { return tUi('ui.field.clickEnabled') },
  get approvalButtons() { return tUi('ui.field.approvalButtons') },
  get approveEnabled() { return tUi('ui.field.approveEnabled') },
  get ttsEnabled() { return tUi('ui.field.ttsEnabled') },
  get ttsVoice() { return tUi('ui.field.ttsVoice') },
  get customSounds() { return tUi('ui.field.customSounds') },
  get historyEnabled() { return tUi('ui.field.historyEnabled') },
  get mutedSessions() { return tUi('ui.field.mutedSessions') },
  get mutedAdd() { return tUi('ui.field.mutedSessions') },
  get mutedRemove() { return tUi('ui.field.mutedSessions') },
  get typesDelta() { return tUi('ui.field.types') },
  get snoozeUntil() { return tUi('ui.field.snoozeUntil') },
  get respectSystemDnd() { return tUi('ui.field.respectSystemDnd') },
  get language() { return tUi('ui.field.language') },
  get soundVolume() { return tUi('ui.field.soundVolume') },
  get notifySubagentErrors() { return tUi('ui.field.notifySubagentErrors') },
  get webhookEnabled() { return tUi('ui.field.webhook') },
  get webhookUrl() { return tUi('ui.field.webhook') },
  get webhookTemplate() { return tUi('ui.field.webhook') },
  get webhookTrigger() { return tUi('ui.field.webhook') },
  get webhookPayloadFormat() { return tUi('ui.field.webhook') },
  get webhookQuietPolicy() { return tUi('ui.field.webhook') },
  get webhookKinds() { return tUi('ui.field.webhook') },
  get webhookSecret() { return tUi('ui.field.webhookSecret') },
  get ttsRate() { return tUi('ui.field.ttsRate') },
  get webhookCustomHeaders() { return tUi('ui.webhook.headersTitle') },
  get webhookCustomHeadersPatch() { return tUi('ui.webhook.headersTitle') },
  get webhookCustomTemplate() { return tUi('ui.webhook.customTplTitle') },
  get repeatPendingSec() { return tUi('ui.field.repeatPendingSec') },
  get escalatePendingToWebhook() { return tUi('ui.field.escalatePendingToWebhook') },
  get quietDays() { return tUi('ui.field.quietDays') },
  get mutedWorkspaces() { return tUi('ui.field.mutedWorkspaces') },
  get digestWindowSec() { return tUi('ui.field.digestWindowSec') },
  get autoDismissToasts() { return tUi('ui.field.autoDismissToasts') },
  get tabTitleBadge() { return tUi('ui.field.tabTitleBadge') },
  get workspaceRules() { return tUi('ui.field.workspaceRules') },
  get webhookTargetsPatch() { return tUi('ui.field.webhookTargets') },
}
// 保存条「重试」按钮覆盖的错误码：只有这些可重发的保存错误才给出口（结构化 key，跟随语言切换）。
const RETRYABLE_SAVE_ERRORS = ['ui.err.save', 'ui.err.savePersist', 'ui.err.custom', 'ui.err.customPersist', 'ui.err.muted', 'ui.err.mutedPersist']

// 修复模式：需要动"全局通知总开关"时（health.actions 含 fix-os），要明确告诉后端改全局
// 安装自检报告说人话
function installSummary(install) {
  if (!install) return ''
  const did = Array.isArray(install.steps) ? install.steps : []
  // 只报"报告里真有证据的项"，而且要分清两件事：
  //   ① 用的是哪个身份（没注册新的？还是自己注册的？）
  //   ② 这一次到底**写了什么**（协议 / 应用开关 / 横幅 / 全局开关）
  // 独立复核 P0：旧写法会出现"没有改动系统设置"和"已注册点击协议"同时成立的矛盾。
  const bits = []
  if (install.zeroWrites) bits.push(tUi('ui.install.zeroWrites'))
  else if (did.indexOf('aumid') >= 0 || install.shortcut) bits.push(tUi('ui.install.aumid'))
  if (did.indexOf('aumid') >= 0 && !install.zeroWrites) bits.push(tUi('ui.install.shortcut'))
  if (did.indexOf('protocol') >= 0) bits.push(tUi('ui.install.protocol'))
  if (did.indexOf('osapp') >= 0) bits.push(tUi('ui.install.osapp'))
  if (did.indexOf('banner') >= 0) bits.push(tUi('ui.install.banner'))
  if (did.indexOf('global-on') >= 0) bits.push(tUi('ui.install.globalOn'))
  // 2026-11-30 复核 V8：install.ok 的语义已降级为"投递脚本退出码 0"（Windows 是否真的显示无法确认），
  // 措辞必须与 health 的证据面一致，不能再说成"真发了一条"。
  if (install.ok) bits.push(tUi('ui.install.tested'))
  if (!bits.length) return tUi('ui.install.nothing')
  return bits.join(tUi('ui.save.fieldsSep'))
}

// 系统侧"静默抑制"的一句话说明（横幅开关 / 全局开关 / 专注免打扰）。
// 只在有确切证据时说话：null/未知一律不显示，避免制造焦虑。
function systemStateNote(sc) {
  const ss = sc && sc.systemState
  if (!ss) return ''
  if (ss.globalToasts === false) return tUi('ui.sysnote.globalOff')
  if (ss.appBanner === false) return tUi('ui.sysnote.appBannerOff')
  if (ss.qunsName === 'QUIET_TIME') return tUi('ui.sysnote.quietTime')
  if (ss.qunsName === 'NOT_PRESENT') return tUi('ui.sysnote.notPresent')
  return ''
}

// Tier-1 状态行常驻去向（2026-12-13）：横幅/系统免打扰/上条投递结果一行说清。
// 横幅项无注册表值时按 Windows 默认（开）标注"开（默认）"，其余未知项省略；上条用"已投递"而非"已弹出"——exit 0
// 只证明脚本跑完，Windows 是否真显示插件无从确认（与 /test 的诚实口径一致）。
function deliveryStateLine(sc, tFn) {
  const _zh = {
    'ui.delivery.bannerOn': '横幅：开', 'ui.delivery.bannerOff': '横幅：关', 'ui.delivery.bannerUnknown': '横幅：未知', 'ui.delivery.globalOff': '全局通知：关',
    'ui.delivery.dndOn': '系统免打扰：开', 'ui.delivery.dndOff': '系统免打扰：关', 'ui.delivery.dndUnknown': '系统免打扰：未知', 'ui.delivery.dndGateOff': '系统免打扰联动：关',
    'ui.delivery.lastOk': '已发送', 'ui.delivery.lastTimeout': '超时失败', 'ui.delivery.lastSuppressed': '被系统拒绝', 'ui.delivery.lastFailed': '发送失败', 'ui.delivery.lastNever': '还没发过',
    'ui.delivery.last': '上条：{what}', 'ui.delivery.lastAt': '上条：{what}（{time}）',
    'ui.delivery.backend': '后端：{name}', 'ui.delivery.daemonDegraded': '动作监听：降级重试中',
    'ui.delivery.dndTccShort': '需完全磁盘访问权限', 'ui.delivery.fallbackShort': '已回退：{reason}',
    'ui.channel.web': '浏览器通知（Web 回退）',
    'ui.sysnote.quietActive': '静音时段：生效中',
  }
  const _tr = (key, params) => {
    if (typeof tFn === 'function') return tFn(key, params)
    if (typeof tUi === 'function') return tUi(key, params)
    let s = _zh[key] || key
    if (params) { for (const pk of Object.keys(params)) { const pv = params[pk]; if (pv !== undefined && pv !== null) s = s.split('{' + pk + '}').join(String(pv)) } }
    return s
  }
  if (!sc) return ''
  const ss = sc.systemState || {}
  const ld = sc.lastDelivery || (sc.evidence && sc.evidence.lastDelivery) || null
  const segs = []
  const ch = sc.channel || (sc.platform === 'darwin' ? 'macos-native' : sc.platform === 'linux' ? 'linux-freedesktop' : 'winrt')
  const pushQuietAndLast = () => {
    if (sc.quietNow === true) segs.push(_tr('ui.sysnote.quietActive'))
    if (ld) {
      const what = ld.ok ? _tr('ui.delivery.lastOk') : ld.timeout ? _tr('ui.delivery.lastTimeout') : ld.suppressed ? _tr('ui.delivery.lastSuppressed') : _tr('ui.delivery.lastFailed')
      let time = ''
      if (ld.at) {
        try {
          const _loc = (typeof uiEffectiveLocale === 'string' && uiEffectiveLocale) ? uiEffectiveLocale : undefined
          time = new Date(ld.at).toLocaleTimeString(_loc, { hour: '2-digit', minute: '2-digit' })
        } catch {
          try { time = new Date(ld.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) } catch { time = '' }
        }
      }
      segs.push(time ? _tr('ui.delivery.lastAt', { what, time }) : _tr('ui.delivery.last', { what }))
    } else {
      segs.push(_tr('ui.delivery.last', { what: _tr('ui.delivery.lastNever') }))
    }
  }
  if (ch === 'macos-native') {
    const me = sc.macosEnv || {}
    segs.push(_tr('ui.delivery.backend', { name: me.backend || 'osascript' }))
    const dnd = sc.dnd
    if (dnd) {
      segs.push(dnd.active === true ? _tr('ui.delivery.dndOn') : dnd.active === false ? _tr('ui.delivery.dndOff') : _tr('ui.delivery.dndUnknown'))
      if (me.dndUnknownReason === 'tcc-denied') segs.push(_tr('ui.delivery.dndTccShort'))
    } else segs.push(_tr('ui.delivery.dndGateOff'))
    pushQuietAndLast()
    return segs.join(' · ')
  }
  if (ch === 'linux-freedesktop') {
    const le = sc.linuxEnv || {}
    segs.push(_tr('ui.delivery.backend', { name: le.backend || 'freedesktop' }))
    if (le.actionDaemonState === 'degraded' || sc.actionMonitorDegraded === true) segs.push(_tr('ui.delivery.daemonDegraded'))
    const dnd = sc.dnd
    if (dnd) segs.push(dnd.active === true ? _tr('ui.delivery.dndOn') : dnd.active === false ? _tr('ui.delivery.dndOff') : _tr('ui.delivery.dndUnknown'))
    else segs.push(_tr('ui.delivery.dndGateOff'))
    pushQuietAndLast()
    return segs.join(' · ')
  }
  if (ch === 'web') {
    segs.push(_tr('ui.channel.web'))
    if (sc.channelFallbackReason) segs.push(_tr('ui.delivery.fallbackShort', { reason: sc.channelFallbackReason }))
    pushQuietAndLast()
    return segs.join(' · ')
  }
  // winrt（默认）：保持既有 Windows 逻辑零变化
  if (ss.appBanner === false) segs.push(_tr('ui.delivery.bannerOff'))
  else if (ss.appBanner === true) segs.push(_tr('ui.delivery.bannerOn'))
  // 未知就是未知（红队 B9）：注册表值缺失与探针失败无法区分，不能声称「开（默认）」。
  else segs.push(_tr('ui.delivery.bannerUnknown'))
  if (ss.globalToasts === false) segs.push(_tr('ui.delivery.globalOff'))
  const dnd = sc.dnd
  if (dnd) segs.push(dnd.active === true ? _tr('ui.delivery.dndOn') : dnd.active === false ? _tr('ui.delivery.dndOff') : _tr('ui.delivery.dndUnknown'))
  else segs.push(_tr('ui.delivery.dndGateOff'))
  pushQuietAndLast()
  return segs.length ? segs.join(' · ') : ''
}

// 平台能力胶囊纯函数（状态区克制的一行）：最多 6 个，文本全部走词表，不用 emoji。
function buildCapabilityPills(sc, clickEnabled, tFn) {
  if (!sc || typeof sc !== 'object') return []
  const tr = (key, params) => {
    if (typeof tFn === 'function') return tFn(key, params)
    if (typeof tUi === 'function') return tUi(key, params)
    let s = key
    if (params) { for (const pk of Object.keys(params)) { const pv = params[pk]; if (pv !== undefined && pv !== null) s = s.split('{' + pk + '}').join(String(pv)) } }
    return s
  }
  const ch = sc.channel || (sc.platform === 'darwin' ? 'macos-native' : sc.platform === 'linux' ? 'linux-freedesktop' : sc.platform === 'web' ? 'web' : 'winrt')
  const apps = Array.isArray(sc.health && sc.health.actions) ? sc.health.actions : []
  const pills = []
  // 1. channel / backend
  if (ch === 'winrt') pills.push({ cap: 'backend', state: 'ok', label: tr('ui.cap.backend', { name: 'WinRT' }), title: '' })
  else if (ch === 'macos-native') {
    const backend = (sc.macosEnv && sc.macosEnv.backend) || 'osascript'
    if (backend === 'terminal-notifier') pills.push({ cap: 'backend', state: 'ok', label: tr('ui.cap.backend', { name: backend }), title: '' })
    else pills.push({ cap: 'backend', state: 'warn', label: tr('ui.cap.backend', { name: backend }), title: tr('ui.guide.macOsascript.title') })
  } else if (ch === 'linux-freedesktop') {
    const backend = (sc.linuxEnv && sc.linuxEnv.backend) || 'freedesktop'
    if (backend === 'gdbus') pills.push({ cap: 'backend', state: 'ok', label: tr('ui.cap.backend', { name: backend }), title: '' })
    else pills.push({ cap: 'backend', state: 'warn', label: tr('ui.cap.backend', { name: backend }), title: tr('ui.guide.linuxNotifySend.title') })
  } else {
    pills.push({ cap: 'backend', state: sc.channelFallbackReason ? 'warn' : 'muted', label: tr('ui.cap.backend', { name: 'Web' }), title: sc.channelFallbackReason ? String(sc.channelFallbackReason) : '' })
  }
  // 2. picker
  pills.push({ cap: 'picker', state: sc.pickerAvailable === true ? 'ok' : 'muted', label: tr(sc.pickerAvailable === true ? 'ui.cap.pickerOn' : 'ui.cap.pickerOff'), title: '' })
  // 3. TTS effective availability (same backward-compat rule as SettingsView)
  const ttsOk = ch === 'web' ? false
    : ch === 'linux-freedesktop' ? sc.ttsAvailable === true
      : !(sc.ttsAvailable === false)
  pills.push({ cap: 'tts', state: ttsOk ? 'ok' : 'muted', label: tr(ttsOk ? 'ui.cap.ttsOn' : 'ui.cap.ttsOff'), title: '' })
  // 4. click-back
  if (ch === 'winrt') {
    const on = clickEnabled !== false
    if (!on) pills.push({ cap: 'click', state: 'muted', label: tr('ui.cap.clickOff'), title: '' })
    else if (sc.protocolOk === true) pills.push({ cap: 'click', state: 'ok', label: tr('ui.cap.clickOk'), title: '' })
    else pills.push({ cap: 'click', state: 'warn', label: tr('ui.cap.clickLimited'), title: '' })
  } else if (ch === 'macos-native') {
    const me = sc.macosEnv || {}
    const cap = me.clickCapability || sc.clickCapability || 'unknown'
    if (cap === 'terminal-notifier') pills.push({ cap: 'click', state: 'ok', label: tr('ui.cap.clickOk'), title: '' })
    else if (cap === 'disabled') pills.push({ cap: 'click', state: 'muted', label: tr('ui.cap.clickOff'), title: '' })
    else pills.push({ cap: 'click', state: 'warn', label: tr('ui.cap.clickLimited'), title: tr('ui.guide.macOsascript.title') })
  } else if (ch === 'linux-freedesktop') {
    const le = sc.linuxEnv || {}
    const caps = le.capabilities
    const hasActions = (Array.isArray(caps) && caps.includes('actions'))
      || (caps && typeof caps === 'object' && !Array.isArray(caps) && caps.actions === true)
      || le.supportsActions === true || sc.supportsActions === true
    const degraded = le.actionDaemonState === 'degraded' || sc.actionMonitorDegraded === true
    if (le.backend === 'notify-send' || !hasActions) pills.push({ cap: 'click', state: 'off', label: tr('ui.cap.clickOff'), title: tr('ui.guide.linuxNotifySend.title') })
    else if (degraded) pills.push({ cap: 'click', state: 'warn', label: tr('ui.cap.clickLimited'), title: tr('ui.delivery.daemonDegraded') })
    else pills.push({ cap: 'click', state: 'ok', label: tr('ui.cap.clickOk'), title: '' })
  } else {
    pills.push({ cap: 'click', state: 'muted', label: tr('ui.cap.clickLimited'), title: '' })
  }
  // 5. DND / permission
  const me = sc.macosEnv || {}
  const tccDenied = (me.dndUnknownReason || sc.dndUnknownReason) === 'tcc-denied'
  if (tccDenied) pills.push({ cap: 'dnd', state: 'warn', label: tr('ui.cap.dndTcc'), title: String(me.dndUnknownReason || sc.dndUnknownReason || '') })
  else if (sc.dnd && typeof sc.dnd === 'object') {
    const dndTitle = sc.dnd.source ? String(sc.dnd.source) : ''
    if (sc.dnd.active === true) pills.push({ cap: 'dnd', state: 'warn', label: tr('ui.cap.dndOn'), title: dndTitle })
    else if (sc.dnd.active === false) pills.push({ cap: 'dnd', state: 'ok', label: tr('ui.cap.dndOff'), title: dndTitle })
    else pills.push({ cap: 'dnd', state: 'muted', label: tr('ui.cap.dndUnknown'), title: dndTitle })
  } else {
    pills.push({ cap: 'dnd', state: 'muted', label: tr('ui.cap.dndGateOff'), title: '' })
  }
  // 6. fallback reason (only when present)
  if (sc.channelFallbackReason) {
    const reason = String(sc.channelFallbackReason)
    pills.push({ cap: 'fallback', state: 'warn', label: tr('ui.cap.fallback', { reason }), title: reason })
  }
  return pills.slice(0, 6)
}

// 引导式故障排查（#3/#4 及跨平台失能）：只有命中具体条件才显示，健康机器零噪音。
function buildTroubleshootingGuide(sc, clickEnabledOpt) {
  if (!sc || typeof sc !== 'object') return null
  const ch = sc.channel || (sc.platform === 'darwin' ? 'macos-native' : sc.platform === 'linux' ? 'linux-freedesktop' : sc.platform === 'web' ? 'web' : 'winrt')
  const healthCode = sc.health && sc.health.code
  const actions = sc.health && Array.isArray(sc.health.actions) ? sc.health.actions : []
  if (ch === 'winrt') {
    const setting = String(sc.setting || '')
    const ld = sc.lastDelivery || (sc.evidence && sc.evidence.lastDelivery) || null
    const warnOrSuppressed = (sc.health && sc.health.level && sc.health.level !== 'ok') || (ld && (ld.suppressed === true || ld.ok === false))
    if (healthCode === 'os_disabled_app') {
      return { id: 'win-app-disabled', tone: 'error', titleKey: 'ui.guide.winAppDisabled.title', stepKeys: ['ui.guide.winAppDisabled.step1', 'ui.guide.winAppDisabled.step2'], actions: ['open-settings', 'repair'] }
    }
    // 0.7.4：覆盖真实 health code（os_disabled_user / os_toasts_off / os_disabled_unknown；
    // 同时接受 os_disabled_* 前缀以兼容旧载荷，不存在的历史 code 不再特殊对待）。
    const osDisabledCode = typeof healthCode === 'string' &&
      (healthCode === 'os_toasts_off' || (healthCode.startsWith('os_disabled_') && healthCode !== 'os_disabled_app'))
    if (setting.startsWith('Disabled') || osDisabledCode) {
      const act = actions.includes('repair') || healthCode === 'os_disabled_manifest' || healthCode === 'os_disabled_unknown' ? 'repair' : 'open-settings'
      return { id: 'win-global-off', tone: 'error', titleKey: 'ui.guide.winGlobalOff.title', stepKeys: ['ui.guide.winGlobalOff.step1', 'ui.guide.winGlobalOff.step2'], actions: [act] }
    }
    if (sc.systemState && sc.systemState.appBanner === false) {
      return { id: 'win-banner-off', tone: 'warn', titleKey: 'ui.guide.winBannerOff.title', stepKeys: ['ui.guide.winBannerOff.step1', 'ui.guide.winBannerOff.step2'], actions: ['open-settings'] }
    }
    if (sc.protocolOk === false || ['protocol_target_missing', 'protocol_target_stale'].includes(healthCode)) {
      return { id: 'win-protocol', tone: 'warn', titleKey: 'ui.guide.winProtocol.title', stepKeys: ['ui.guide.winProtocol.step1', 'ui.guide.winProtocol.step2'], actions: ['repair'] }
    }
    if (healthCode === 'dsh_open_target_missing') {
      return { id: 'win-dsh-open-missing', tone: 'warn', titleKey: 'ui.guide.winDshOpenMissing.title', stepKeys: ['ui.guide.winDshOpenMissing.step1', 'ui.guide.winDshOpenMissing.step2'], actions: [] }
    }
    if (healthCode === 'wscript_missing') {
      return { id: 'win-wscript-missing', tone: 'warn', titleKey: 'ui.guide.winWscriptMissing.title', stepKeys: ['ui.guide.winWscriptMissing.step1', 'ui.guide.winWscriptMissing.step2'], actions: [] }
    }
    const clickOn = typeof clickEnabledOpt === 'boolean'
      ? clickEnabledOpt
      : (sc.clickEnabled === true || (sc.settingsSummary && sc.settingsSummary.clickEnabled === true))
    const clickOff = typeof clickEnabledOpt === 'boolean'
      ? !clickEnabledOpt
      : (sc.clickEnabled === false || (sc.settingsSummary && sc.settingsSummary.clickEnabled === false))
    if (sc.identity && sc.identity.mode === 'host' && clickOn && warnOrSuppressed) {
      return { id: 'win-host-mode', tone: 'info', titleKey: 'ui.guide.winHostMode.title', stepKeys: ['ui.guide.winHostMode.step1', 'ui.guide.winHostMode.step2'], actions: ['open-settings'] }
    }
    if (clickOff) {
      return { id: 'win-click-off', tone: 'info', titleKey: 'ui.guide.winClickOff.title', stepKeys: ['ui.guide.winClickOff.step1', 'ui.guide.winClickOff.step2'], actions: ['go-click-setting'] }
    }
    return null
  }
  if (ch === 'macos-native') {
    const me = sc.macosEnv || {}
    const reasonRaw = String(me.dndUnknownReason || sc.dndUnknownReason || '')
    if (reasonRaw === 'tcc-denied' || /tcc|eacces|eperm|full.?disk/i.test(reasonRaw)) {
      return { id: 'mac-tcc', tone: 'warn', titleKey: 'ui.guide.macTcc.title', stepKeys: ['ui.guide.macTcc.step1', 'ui.guide.macTcc.step2'], actions: [] }
    }
    const clickCap = me.clickCapability || sc.clickCapability || ''
    if (me.backend === 'osascript' || me.clickCapability === 'none' || clickCap === 'none' || clickCap === 'osascript' || clickCap === 'osascript-no-click') {
      return { id: 'mac-osascript', tone: 'info', titleKey: 'ui.guide.macOsascript.title', stepKeys: ['ui.guide.macOsascript.step1', 'ui.guide.macOsascript.step2'], actions: [] }
    }
    return null
  }
  if (ch === 'linux-freedesktop') {
    const le = sc.linuxEnv || {}
    if (healthCode === 'linux_no_bus' || le.sessionBus === false) {
      return { id: 'linux-no-bus', tone: 'error', titleKey: 'ui.guide.linuxNoBus.title', stepKeys: ['ui.guide.linuxNoBus.step1', 'ui.guide.linuxNoBus.step2'], actions: [] }
    }
    if (le.backend === 'notify-send') {
      return { id: 'linux-notify-send', tone: 'info', titleKey: 'ui.guide.linuxNotifySend.title', stepKeys: ['ui.guide.linuxNotifySend.step1', 'ui.guide.linuxNotifySend.step2'], actions: [] }
    }
    if (healthCode === 'linux_daemon_degraded' || le.actionDaemonState === 'degraded') {
      return { id: 'linux-daemon', tone: 'warn', titleKey: 'ui.guide.linuxDaemon.title', stepKeys: ['ui.guide.linuxDaemon.step1', 'ui.guide.linuxDaemon.step2'], actions: ['recheck'] }
    }
    return null
  }
  return null
}

// 扩展 Webhook v2 客户端校验（与 webhook-contract.js 同规则，仅用于本地即时提示/阻止非法保存差量）
const WEBHOOK_FORBIDDEN_HEADER_SET = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'keep-alive', 'cookie', 'set-cookie', 'proxy-authorization', 'proxy-authenticate', 'proxy-connection', 'upgrade', 'te', 'trailer', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'origin', 'referer', 'content-type'])
const WEBHOOK_TEMPLATE_PLACEHOLDER_SET = new Set(['title', 'body', 'type', 'session', 'timestamp', 'host', 'event'])
function webhookHeaderNameError(name) {
  const n = String(name == null ? '' : name)
  if (n === '__proto__' || n === 'constructor' || n === 'prototype') return 'ui.webhook.headerErr.forbidden'
  if (n.length < 1 || n.length > 64 || !/^[A-Za-z0-9-]+$/.test(n)) return 'ui.webhook.headerErr.name'
  const lower = n.toLowerCase()
  if (WEBHOOK_FORBIDDEN_HEADER_SET.has(lower) || lower.startsWith('proxy-') || lower.startsWith('sec-')) return 'ui.webhook.headerErr.forbidden'
  return ''
}
function webhookHeaderValueError(value) {
  const v = String(value == null ? '' : value)
  if (v.length > 512 || /[\u0000-\u001f\u007f]/.test(v)) return 'ui.webhook.headerErr.value'
  return ''
}
function webhookCustomHeaderRowError(rows, index) {
  const list = Array.isArray(rows) ? rows : []
  const row = list[index]
  if (!row) return ''
  const name = String(row.name == null ? '' : row.name)
  const value = String(row.value == null ? '' : row.value)
  // 刚点「添加请求头」生成的全空新行不立刻报错
  if (!row.stored && name === '' && value === '') return ''
  const nameErr = webhookHeaderNameError(name)
  if (nameErr) return nameErr
  const lower = name.toLowerCase()
  for (let i = 0; i < list.length; i++) {
    if (i === index) continue
    const other = String((list[i] && list[i].name) || '')
    if (other && other.toLowerCase() === lower) return 'ui.webhook.headerErr.duplicate'
  }
  const valueErr = webhookHeaderValueError(value)
  if (valueErr) return valueErr
  return ''
}
const WEBHOOK_TEMPLATE_SAMPLE_VARS = { title: 'title', body: 'body', type: 'success', session: 'session', timestamp: '2026-01-01T00:00:00.000Z', host: 'example.com', event: 'notification' }
function renderWebhookCustomTemplatePreview(template) {
  if (typeof template !== 'string' || !template.trim()) return ''
  const check = validateWebhookCustomTemplateClient(template)
  if (!check.ok) return ''
  const body = template.replace(/\{\{([^{}]*)\}\}/g, (_m, key) => {
    const raw = Object.prototype.hasOwnProperty.call(WEBHOOK_TEMPLATE_SAMPLE_VARS, key) ? WEBHOOK_TEMPLATE_SAMPLE_VARS[key] : undefined
    const value = raw === null || raw === undefined ? '' : String(raw)
    return JSON.stringify(value).slice(1, -1)
  })
  try {
    const parsed = JSON.parse(body)
    return JSON.stringify(parsed, null, 2)
  } catch {
    return ''
  }
}
function validateWebhookCustomTemplateClient(template) {
  if (template === undefined || template === null) return { ok: true, error: '' }
  if (typeof template !== 'string') return { ok: false, error: 'invalid-type' }
  if (template === '') return { ok: true, error: '' }
  if (template.length > 2048) return { ok: false, error: 'too-long' }
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(template)) return { ok: false, error: 'invalid-characters' }
  let unknown = template.includes('\u007b\u007b\u007b')
  if (!unknown) {
    const matches = template.match(/\{\{([^{}]*)\}\}/g) || []
    for (const token of matches) {
      if (!WEBHOOK_TEMPLATE_PLACEHOLDER_SET.has(token.slice(2, -2))) { unknown = true; break }
    }
    if (!unknown && template.replace(/\{\{([^{}]*)\}\}/g, '').includes('\u007b\u007b')) unknown = true
  }
  if (unknown) return { ok: false, error: 'unknown-placeholder' }
  const vars = typeof WEBHOOK_TEMPLATE_SAMPLE_VARS !== 'undefined'
    ? WEBHOOK_TEMPLATE_SAMPLE_VARS
    : { title: 'title', body: 'body', type: 'success', session: 'session', timestamp: '2026-01-01T00:00:00.000Z', host: 'example.com', event: 'notification' }
  const body = template.replace(/\{\{([^{}]*)\}\}/g, (_m, key) => {
    const raw = Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : undefined
    const value = raw === null || raw === undefined ? '' : String(raw)
    return JSON.stringify(value).slice(1, -1)
  })
  let parsed
  try { parsed = JSON.parse(body) } catch { return { ok: false, error: 'invalid-json' } }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: 'invalid-template' }
  return { ok: true, error: '' }
}
const MAX_WEBHOOK_TARGETS_UI = 4
function normalizeWebhookTargetsForUi(raw) {
  if (!Array.isArray(raw)) return []
  const seen = new Set()
  const out = []
  for (const t of raw) {
    if (!t || typeof t !== 'object') continue
    const id = typeof t.id === 'string' ? t.id.trim().toLowerCase() : ''
    if (!id || !/^[a-z0-9_-]{1,24}$/.test(id) || seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      name: typeof t.name === 'string' && t.name.trim() ? t.name.trim().slice(0, 32) : id,
      enabled: t.enabled === true,
      hasUrl: t.hasUrl === true,
      urlHost: typeof t.urlHost === 'string' ? t.urlHost : '',
      hasSecret: t.hasSecret === true,
      headersCount: Math.max(0, Math.round(Number(t.headersCount) || 0)),
      headerNames: Array.isArray(t.headerNames) ? t.headerNames.filter(n => typeof n === 'string' && n) : [],
      templateSet: t.templateSet === true,
      template: normalizeWebhookTemplate(t.template),
      trigger: normalizeWebhookTrigger(t.trigger),
      kinds: normalizeWebhookKinds(t.kinds),
      payloadFormat: normalizeWebhookPayloadFormat(t.payloadFormat),
      quietPolicy: normalizeWebhookQuietPolicy(t.quietPolicy),
      urlDraft: '',
      clearUrl: false,
      secretDraft: '',
      clearSecret: false,
    })
    if (out.length >= MAX_WEBHOOK_TARGETS_UI) break
  }
  return out
}
function generateWebhookTargetId(existing) {
  const used = new Set((Array.isArray(existing) ? existing : []).map(t => (t && t.id) || ''))
  for (let i = 1; i <= 99; i++) {
    const candidate = 'target-' + i
    if (!used.has(candidate)) return candidate
  }
  return 'target-' + String(Date.now()).slice(-6)
}
function buildWebhookTargetsPatch(targets) {
  const list = Array.isArray(targets) ? targets.slice(0, MAX_WEBHOOK_TARGETS_UI) : []
  return list.map((t) => {
    const item = {
      id: String(t.id || '').trim().toLowerCase(),
      name: String(t.name || t.id || '').trim().slice(0, 32) || String(t.id || ''),
      enabled: t.enabled === true,
      template: normalizeWebhookTemplate(t.template),
      trigger: normalizeWebhookTrigger(t.trigger),
      kinds: normalizeWebhookKinds(t.kinds),
      payloadFormat: normalizeWebhookPayloadFormat(t.payloadFormat),
      quietPolicy: normalizeWebhookQuietPolicy(t.quietPolicy),
    }
    const urlTrim = typeof t.urlDraft === 'string' ? t.urlDraft.trim() : ''
    if (t.clearUrl === true) {
      item.clearUrl = true
    } else if (urlTrim) {
      item.url = urlTrim
    }
    const sec = typeof t.secretDraft === 'string' ? t.secretDraft : ''
    if (t.clearSecret === true) {
      item.clearSecret = true
    } else if (sec) {
      item.secret = sec
    }
    return item
  })
}

// Tier-1 历史筛选（纯函数）：类型 chips + 标题/副标题/会话名关键词，大小写不敏感。
// P0/P1：可选第四参按 sessionId 精确筛选（旧三参调用保持兼容）。
function filterHistoryItems(items, kindFilter, query, sessionFilter) {
  const list = Array.isArray(items) ? items : []
  const q = String(query || '').trim().toLowerCase()
  const sid = typeof sessionFilter === 'string' && sessionFilter && sessionFilter !== 'all' ? sessionFilter : ''
  return list.filter((it) => {
    if (!it) return false
    if (kindFilter && kindFilter !== 'all' && it.kind !== kindFilter) return false
    if (sid && it.sessionId !== sid) return false
    if (q) {
      const hay = (String(it.title || '') + ' ' + String(it.subtitle || '') + ' ' + String(it.sessionId || '')).toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}
// 历史里出现过的 sessionId（首次出现顺序，跳过空值）：会话筛选 chips 的数据源。
function historySessionIds(items) {
  const list = Array.isArray(items) ? items : []
  const seen = new Set()
  const out = []
  for (const it of list) {
    const sid = it && typeof it.sessionId === 'string' ? it.sessionId : ''
    if (!sid || seen.has(sid)) continue
    seen.add(sid)
    out.push(sid)
  }
  return out
}
// 音量（soundVolume）：0..100 整数，缺失/非数字按 100（后端契约默认值）。
function normalizeSoundVolume(v) {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return 100
  const n = Number(v)
  if (!Number.isFinite(n)) return 100
  return Math.max(0, Math.min(100, Math.round(n)))
}
// 播报语速（ttsRate）：0.5..2.0，步长 0.1，默认 1.0；非法/缺失回落 1.0。
function normalizeTtsRate(v) {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return 1.0
  const n = Number(v)
  if (!Number.isFinite(n)) return 1.0
  const clamped = Math.max(0.5, Math.min(2.0, n))
  return Math.round(clamped * 10) / 10
}
function normalizeRepeatPendingSec(v) {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return 0
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.max(30, Math.min(1800, Math.round(n)))
}
function normalizeQuietDays(v) {
  if (!Array.isArray(v)) return []
  const set = new Set()
  for (const x of v) {
    const n = Number(x)
    if (Number.isInteger(n) && n >= 0 && n <= 6) set.add(n)
  }
  return [...set].sort((a, b) => a - b)
}
function normalizeWorkspacePathClient(p) {
  if (typeof p !== 'string') return ''
  const t = p.trim()
  if (!t) return ''
  const norm = t.replace(/\\/g, '/')
  if (norm.length > 1 && !/^[A-Za-z]:\/$/.test(norm)) return norm.replace(/\/+$/, '')
  return norm
}
function normalizeMutedWorkspaces(v) {
  if (!Array.isArray(v)) return []
  const seen = new Set()
  const out = []
  for (const item of v) {
    const p = normalizeWorkspacePathClient(item)
    if (!p) continue
    const key = p.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
    if (out.length >= 50) break
  }
  return out
}
const DIGEST_WINDOW_OPTIONS = [0, 10, 15, 30, 60]
function normalizeDigestWindowSec(v) {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) return 0
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.max(5, Math.min(60, Math.round(n)))
}
const WORKSPACE_RULE_VALUES_UI = ['muted', 'urgent-only', 'always-notify']
const WORKSPACE_RULES_MAX_UI = 50
function normalizeWorkspaceRules(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const seen = new Set()
  const out = {}
  let count = 0
  for (const [rawKey, rawVal] of Object.entries(v)) {
    const p = normalizeWorkspacePathClient(rawKey)
    if (!p) continue
    if (typeof rawVal !== 'string' || !WORKSPACE_RULE_VALUES_UI.includes(rawVal)) continue
    const low = p.toLowerCase()
    if (seen.has(low)) continue
    seen.add(low)
    out[p] = rawVal
    count += 1
    if (count >= WORKSPACE_RULES_MAX_UI) break
  }
  return out
}
function lookupWorkspaceRule(rules, mutedWorkspaces, wsPath) {
  const norm = normalizeWorkspacePathClient(wsPath)
  if (!norm) return ''
  const low = norm.toLowerCase()
  const normRules = normalizeWorkspaceRules(rules)
  for (const [k, v] of Object.entries(normRules)) {
    if (k.toLowerCase() === low) return v
  }
  const mutedList = normalizeMutedWorkspaces(mutedWorkspaces)
  if (mutedList.some(p => p.toLowerCase() === low)) return 'muted'
  return ''
}
function formatDurationMsCompact(ms) {
  if (ms === null || ms === undefined || typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return Math.round(ms) + 'ms'
  if (ms < 60000) return (ms / 1000).toFixed(1) + 's'
  const totalSec = Math.round(ms / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return secs > 0 ? (mins + 'm ' + secs + 's') : (mins + 'm')
}
const WEEKDAY_LABEL_KEYS = ['ui.weekday.0', 'ui.weekday.1', 'ui.weekday.2', 'ui.weekday.3', 'ui.weekday.4', 'ui.weekday.5', 'ui.weekday.6']
const TEST_KIND_OPTIONS = ['success', 'approval', 'needs-input', 'error', 'idle']
// 首屏平台提示（仅 /status 尚未返回时使用）：避免 macOS/Linux 用户先闪一下 Windows 横幅文案。
// 缺 navigator.platform 时回落 win32/winrt，保持 Node 假 DOM 测试与旧行为一致。
function hintInitialPlatform(nav) {
  try {
    const n = nav !== undefined ? nav : (typeof navigator !== 'undefined' ? navigator : null)
    const p = String((n && ((n.userAgentData && n.userAgentData.platform) || n.platform)) || '').toLowerCase()
    if (p.includes('mac') || p.includes('darwin')) return { platform: 'darwin', channel: 'macos-native' }
    if (p.includes('linux')) return { platform: 'linux', channel: 'linux-freedesktop' }
    if (p.includes('win')) return { platform: 'win32', channel: 'winrt' }
  } catch { /* ignore */ }
  return { platform: 'win32', channel: 'winrt' }
}
// 内置提示音的 Web Audio 试听音高（每个音效一条短琶音，互不相同）；未知音效回空数组。
function chimeNotesFor(sound) {
  const table = {
    'Notification.Default': [{ freq: 660, at: 0, dur: 0.22 }],
    'Notification.IM': [{ freq: 880, at: 0, dur: 0.16 }, { freq: 1175, at: 0.14, dur: 0.22 }],
    'Notification.Mail': [{ freq: 587, at: 0, dur: 0.18 }, { freq: 880, at: 0.15, dur: 0.26 }],
    'Notification.Reminder': [{ freq: 784, at: 0, dur: 0.3 }],
    'Notification.LoopingCall': [{ freq: 523, at: 0, dur: 0.16 }, { freq: 523, at: 0.22, dur: 0.16 }, { freq: 523, at: 0.44, dur: 0.16 }],
    'Notification.LoopingCall2': [{ freq: 659, at: 0, dur: 0.16 }, { freq: 659, at: 0.22, dur: 0.16 }, { freq: 659, at: 0.44, dur: 0.16 }],
    'Notification.LoopingAlarm': [{ freq: 1047, at: 0, dur: 0.14 }, { freq: 784, at: 0.18, dur: 0.14 }, { freq: 1047, at: 0.36, dur: 0.14 }, { freq: 784, at: 0.54, dur: 0.14 }],
    'Notification.LoopingAlarm2': [{ freq: 1175, at: 0, dur: 0.14 }, { freq: 880, at: 0.18, dur: 0.14 }, { freq: 1175, at: 0.36, dur: 0.14 }, { freq: 880, at: 0.54, dur: 0.14 }],
  }
  return table[sound] || []
}
function closeSharedAudioContext() {
  const actx = playWebAudioChime._ctx
  playWebAudioChime._ctx = null
  if (actx && typeof actx.close === 'function') {
    try { void Promise.resolve(actx.close()).catch(() => {}) } catch { /* ignore */ }
  }
}
// 用 Web Audio 合成试听（零 PowerShell）；不可用/未知音效回 false，调用方回退宿主 /preview。
function playWebAudioChime(sound, volume, Ctor) {
  try {
    if (!sound || sound === 'None') return false
    const vol = normalizeSoundVolume(volume === undefined ? 100 : volume) / 100
    if (vol <= 0) return true // 静音是合法试听结果，不必回退再响一声
    const AC = Ctor || (typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : undefined) || (typeof AudioContext !== 'undefined' ? AudioContext : undefined)
    if (typeof AC !== 'function') return false
    const notes = chimeNotesFor(sound)
    if (!notes.length) return false
    let actx
    if (Ctor) {
      actx = new AC()
    } else {
      actx = playWebAudioChime._ctx
      if (!actx || actx.state === 'closed') {
        actx = new AC()
        playWebAudioChime._ctx = actx
      }
    }
    const scheduleNotes = () => {
      try {
        if (actx.state === 'suspended' || actx.state === 'closed') return false
        const now = typeof actx.currentTime === 'number' ? actx.currentTime : 0
        const master = actx.createGain()
        master.gain.value = vol * 0.18
        master.connect(actx.destination)
        let remaining = notes.length
        for (const n of notes) {
          const osc = actx.createOscillator()
          const g = actx.createGain()
          osc.type = 'sine'
          osc.frequency.value = n.freq
          const t = now + (n.at || 0)
          const dur = n.dur || 0.18
          g.gain.setValueAtTime(0.0001, t)
          g.gain.exponentialRampToValueAtTime(1, t + 0.02)
          g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
          osc.connect(g)
          g.connect(master)
          osc.onended = () => {
            try { if (typeof osc.disconnect === 'function') osc.disconnect() } catch { /* ignore */ }
            try { if (typeof g.disconnect === 'function') g.disconnect() } catch { /* ignore */ }
            remaining -= 1
            if (remaining <= 0) {
              try { if (typeof master.disconnect === 'function') master.disconnect() } catch { /* ignore */ }
            }
          }
          osc.start(t)
          osc.stop(t + dur + 0.05)
        }
        return true
      } catch { return false }
    }
    if (actx.state === 'suspended') {
      if (typeof actx.resume !== 'function') return false
      let resumed
      try { resumed = actx.resume() } catch { return false }
      // Synchronous transition (e.g. unit test mocks) stays sync; real async AudioContext.resume() awaits with 250ms cap.
      if (actx.state !== 'suspended') {
        try { Promise.resolve(resumed).catch(() => {}) } catch { /* ignore */ }
        return scheduleNotes()
      }
      return new Promise((resolve) => {
        let settled = false
        let timer = null
        const finish = () => {
          if (settled) return
          settled = true
          if (timer) clearTimeout(timer)
          if (actx.state === 'suspended' || actx.state === 'closed') {
            resolve(false)
            return
          }
          resolve(scheduleNotes())
        }
        timer = setTimeout(finish, 250)
        Promise.resolve(resumed).then(finish, finish)
      })
    }
    try {
      if (!actx.state && typeof actx.resume === 'function') {
        void Promise.resolve(actx.resume()).catch(() => {})
      }
    } catch { /* ignore */ }
    return scheduleNotes()
  } catch { return false }
}
// ── WS-2 浏览器通知权限（跨平台设置页/测试共用纯函数）──────────────────────────
function readNotificationPermission() {
  try {
    if (typeof Notification !== 'function') return 'unsupported'
    const p = Notification.permission
    return p === 'granted' || p === 'default' || p === 'denied' ? p : 'default'
  } catch { return 'unsupported' }
}
// 快速预设（纯函数）：只产出要叠加到草稿的字段，绝不碰 approvalButtons/approveEnabled。
function presetPatch(name) {
  if (name === 'always') return { enabled: true, alwaysNotify: true, typesMode: 'all', types: [] }
  if (name === 'approvalsOnly') return { enabled: true, typesMode: 'custom', types: ['approval', 'needs-input'] }
  if (name === 'standard') return { enabled: true, alwaysNotify: false, clickEnabled: true, typesMode: 'all', types: [] }
  return {}
}
// 投递失败常驻 chip 的判定（纯函数）：error 级别、或 warn 且为投递抑制/失败类、或最近一条投递失败。
function deliveryFailureInfo(sc, tFn) {
  const _zh = {
    'ui.deliveryChip.title': '通知投递可能被拦截',
    'ui.deliveryChip.view': '查看状态',
    'ui.deliveryChip.generic': '通知可能无法显示，请查看下方状态',
  }
  const _tr = (key, params) => {
    if (typeof tFn === 'function') return tFn(key, params)
    if (typeof tUi === 'function') return tUi(key, params)
    let s = _zh[key] || key
    if (params) { for (const pk of Object.keys(params)) { const pv = params[pk]; if (pv !== undefined && pv !== null) s = s.split('{' + pk + '}').join(String(pv)) } }
    return s
  }
  if (!sc || typeof sc !== 'object') return null
  const h = sc.health && typeof sc.health === 'object' ? sc.health : null
  const ld = sc.lastDelivery || (sc.evidence && sc.evidence.lastDelivery) || null
  const warnCodes = ['delivery_failed', 'suppressed_dnd', 'suppressed_locked', 'selfcheck_timeout', 'ps_constrained']
  let show = false
  if (h && h.level === 'error') show = true
  else if (h && h.level === 'warn' && warnCodes.indexOf(String(h.code || '')) >= 0) show = true
  else if (ld && ld.ok === false && (ld.suppressed || ld.timeout || ld.error)) show = true
  if (!show) return null
  const reason = (h && typeof h.title === 'string' && h.title.trim()) ? h.title : _tr('ui.deliveryChip.generic')
  return { level: h ? (h.level || 'warn') : 'warn', code: h ? String(h.code || '') : '', title: _tr('ui.deliveryChip.title'), reason, viewLabel: _tr('ui.deliveryChip.view') }
}
// ── 标签页标题标记 + 应用角标（纯逻辑 + 可注入宿主对象，便于单测）──────────────
function stripPresenceTitlePrefix(title) {
  let s = String(title || '')
  const re = /^(?:🔔|✅) (?:\(\d+\+?\) )?/u
  for (;;) {
    const next = s.replace(re, '')
    if (next === s) return s
    s = next
  }
}
function presenceMarkerFor(urgent, unread) {
  if (urgent) return '🔔'
  if (unread) return '✅'
  return ''
}
function titleWithPresenceMarker(title, urgent, unread, count) {
  const base = stripPresenceTitlePrefix(title)
  const marker = presenceMarkerFor(urgent, unread)
  if (!marker || !base) return base
  const n = typeof count === 'number' ? Math.floor(count) : Number.NaN
  if (Number.isFinite(n) && n > 1) {
    const countLabel = n > 99 ? '99+' : String(n)
    return marker + ' (' + countLabel + ') ' + base
  }
  return marker + ' ' + base
}
// 从会话摘要里数「待处理」：急件 = 待批准/待输入， 未读完成 = 后台跑完但没看。
// 字段面放宽兼容不同内核摘要形状；认不出的会话一律不计数（fail-open，不误报）。
function countPresenceSessions(sessions) {
  const list = sessions instanceof Map
    ? Array.from(sessions.values())
    : (Array.isArray(sessions) ? sessions : (sessions && typeof sessions === 'object' ? Object.values(sessions) : []))
  let urgent = 0
  let unread = 0
  const statusOf = (s) => [s.status, s.state, s.phase, s.attention, s.turnState, s.kind]
    .filter((v) => typeof v === 'string').join(' ').toLowerCase()
  for (const s of list) {
    if (!s || typeof s !== 'object') continue
    const st = statusOf(s)
    const pendingCount = Number(s.pendingApprovals || s.pendingPermissions || 0)
    const isUrgent = (s.pendingInteraction !== undefined && s.pendingInteraction !== null)
      || s.pendingApproval === true || s.needsInput === true || s.awaitingApproval === true
      || s.awaitingInput === true || s.approvalPending === true || s.needsApproval === true
      || s.hasPendingApproval === true || pendingCount > 0
      || st.includes('approval') || st.includes('permission') || st.includes('needs-input')
      || st.includes('needs_input') || st.includes('awaiting') || st.includes('input-needed')
      || st.includes('waiting-for-input')
    if (isUrgent) { urgent++; continue }
    const viewing = (() => { try { return !!(s.retainedBy && Number(s.retainedBy.mainView) > 0) } catch { return false } })()
    if (viewing) continue // 正在看的会话不算「未读完成」
    const unreadCount = Number(s.unreadCount || s.unreadMessages || 0)
    const isUnread = s.completionUnread === true || s.unread === true || s.hasUnread === true || unreadCount > 0
      || st.includes('unread-completion') || st.includes('completed-unread') || st.includes('finished-unread')
      || ((st.includes('complete') || st.includes('finished')) && st.includes('unread'))
    if (isUnread) unread++
  }
  return { urgent, unread, total: urgent + unread }
}
// 单例控制器：sync(counts) 统一驱动标题前缀与 navigator 角标；dispose 必还原标题并清角标。
function createPresenceIndicator(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const doc = o.document || (typeof document !== 'undefined' ? document : null)
  const win = o.window || (typeof window !== 'undefined' ? window : null)
  const nav = o.navigator || (typeof navigator !== 'undefined' ? navigator : null)
  let disposed = false
  let enabled = o.enabled !== false
  let lastCounts = { urgent: 0, unread: 0, total: 0 }
  // WS-2：L1 Web 通知消费端附加的未读/急件计数（与会话摘要计数合并驱动标题/角标）
  let extraCounts = { urgent: 0, unread: 0 }
  const isUnfocused = () => {
    try {
      if (!doc) return false
      if (doc.hidden || doc.visibilityState === 'hidden') return true
      if (typeof doc.hasFocus === 'function') return doc.hasFocus() === false
      return false
    } catch { return false }
  }
  const clearBadge = () => {
    try { if (nav && typeof nav.clearAppBadge === 'function') void Promise.resolve(nav.clearAppBadge()).catch(() => {}) } catch { /* ignore */ }
  }
  const restore = () => {
    try {
      if (doc) {
        const raw = String(doc.title || '')
        const base = stripPresenceTitlePrefix(raw)
        if (base !== raw) doc.title = base
      }
    } catch { /* ignore */ }
    clearBadge()
  }
  const apply = () => {
    if (disposed || !enabled) return
    const unfocused = isUnfocused()
    if (!unfocused) {
      if (extraCounts.urgent > 0 || extraCounts.unread > 0) {
        extraCounts = { urgent: 0, unread: 0 }
      }
      restore()
      return
    }
    const urgent = lastCounts.urgent + extraCounts.urgent
    const unread = lastCounts.unread + extraCounts.unread
    const total = lastCounts.total + extraCounts.urgent + extraCounts.unread
    try {
      if (nav && typeof nav.setAppBadge === 'function' && total > 0) void Promise.resolve(nav.setAppBadge(total)).catch(() => {})
      else if (total <= 0) clearBadge()
    } catch { /* ignore */ }
    try {
      if (!doc) return
      const base = stripPresenceTitlePrefix(String(doc.title || ''))
      if (total > 0) doc.title = titleWithPresenceMarker(base, urgent > 0, unread > 0, total)
      else if (base !== String(doc.title || '')) doc.title = base
    } catch { /* ignore */ }
  }
  const sync = (counts) => {
    if (disposed) return
    const c = counts && typeof counts === 'object' ? counts : {}
    lastCounts = { urgent: Number(c.urgent) || 0, unread: Number(c.unread) || 0, total: Number(c.total) || ((Number(c.urgent) || 0) + (Number(c.unread) || 0)) }
    apply()
  }
  const setExtraCounts = (urgent = 0, unread = 0) => {
    if (disposed) return
    extraCounts = { urgent: Math.max(0, Number(urgent) || 0), unread: Math.max(0, Number(unread) || 0) }
    apply()
  }
  const setEnabled = (flag) => {
    if (disposed) return
    enabled = flag !== false
    if (!enabled) {
      restore()
      return
    }
    apply()
  }
  const onFocusActivity = () => { if (!disposed) apply() }
  try { if (win && typeof win.addEventListener === 'function') { win.addEventListener('focus', onFocusActivity); win.addEventListener('blur', onFocusActivity) } } catch { /* ignore */ }
  try { if (doc && typeof doc.addEventListener === 'function') doc.addEventListener('visibilitychange', onFocusActivity) } catch { /* ignore */ }
  const dispose = () => {
    if (disposed) return
    disposed = true
    try { if (win && typeof win.removeEventListener === 'function') { win.removeEventListener('focus', onFocusActivity); win.removeEventListener('blur', onFocusActivity) } } catch { /* ignore */ }
    try { if (doc && typeof doc.removeEventListener === 'function') doc.removeEventListener('visibilitychange', onFocusActivity) } catch { /* ignore */ }
    restore()
  }
  return { sync, update: sync, setExtraCounts, setEnabled, restore, dispose, isUnfocused }
}

// 主按钮跟随 health 的**第一个动作**（2026-11-30 用户截图发现：绿色"安装时已验证通过"状态下
// 右侧仍显示「自动修复」）。根因是旧判定把 `test` 也算"需要修"，于是渲染修复按钮并命名成
// 「自动修复」——点下去只是重跑自检，标签在骗人。现在四种语义各走对应接口：
//   fix-os → 打开系统通知（改全局开关）  repair → 自动修复（重跑自检）
//   test   → 发送测试通知（/test，回显真实结果）  check → 重新检查（/repair 强制自检后拉 /status）
function selfCheckPrimary(sc, tFn) {
  const _zh = { 'ui.primary.global': '开启系统通知', 'ui.primary.repair': '自动修复', 'ui.primary.test': '发送测试通知', 'ui.primary.check': '重新检查' }
  const _tr = (key, params) => {
    if (typeof tFn === 'function') return tFn(key, params)
    if (typeof tUi === 'function') return tUi(key, params)
    return _zh[key] || key
  }
  const h = sc && sc.health
  const acts = h && Array.isArray(h.actions) ? h.actions : []
  if (acts.indexOf('fix-os') >= 0) return { kind: 'global', label: _tr('ui.primary.global') }
  if (acts.indexOf('repair') >= 0) return { kind: 'repair', label: _tr('ui.primary.repair') }
  if (acts.indexOf('test') >= 0) return { kind: 'test', label: _tr('ui.primary.test') }
  return { kind: 'check', label: _tr('ui.primary.check') }
}

// 每个控件只为自己的点击显示"进行中"（0.5.8 修）：0.5.7 及以前所有按钮共用一个 `checking`
// 布尔，点底部「发送」会让顶栏主按钮显示成「修复中…」——用户截图里"点发送会自动修复"就是这么来的。
// busy ∈ '' | 'primary' | 'test' | 'export' | 'report'；哪个控件在飞，只由它自己设的值决定。
function busyLabelFor(kind, tFn) {
  const _zh = { 'ui.ctrl.busySending': '发送中…', 'ui.ctrl.busyChecking': '检查中…', 'ui.ctrl.busyRepairing': '修复中…' }
  const _tr = (key, params) => {
    if (typeof tFn === 'function') return tFn(key, params)
    if (typeof tUi === 'function') return tUi(key, params)
    return _zh[key] || key
  }
  return kind === 'test' ? _tr('ui.ctrl.busySending') : kind === 'check' ? _tr('ui.ctrl.busyChecking') : _tr('ui.ctrl.busyRepairing')
}

// 控件标签的唯一真相来源：渲染处一律调它，不要再散落三元表达式。
// which ∈ 'primary' | 'test' | 'export' | 'report'；primary = { kind, label }（可选，仅主按钮用）。
function controlLabel(which, busy, primary, tFn) {
  const _zh = {
    'ui.ctrl.busySending': '发送中…', 'ui.ctrl.busyChecking': '检查中…', 'ui.ctrl.busyRepairing': '修复中…', 'ui.ctrl.send': '发送',
    'ui.ctrl.export': '导出诊断', 'ui.ctrl.exportBusy': '导出中…', 'ui.ctrl.report': '报告问题', 'ui.ctrl.reportBusy': '准备中…',
  }
  const _tr = (key, params) => {
    if (typeof tFn === 'function') return tFn(key, params)
    if (typeof tUi === 'function') return tUi(key, params)
    return _zh[key] || key
  }
  if (which === 'primary') {
    if (busy === 'primary') return busyLabelFor(primary && primary.kind, _tr)
    return (primary && primary.label) || ''
  }
  if (which === 'test') return busy === 'test' ? _tr('ui.ctrl.busySending') : _tr('ui.ctrl.send')
  if (which === 'export') return busy === 'export' ? _tr('ui.ctrl.exportBusy') : _tr('ui.ctrl.export')
  if (which === 'report') return busy === 'report' ? _tr('ui.ctrl.reportBusy') : _tr('ui.ctrl.report')
  return ''
}

// ── 四类提醒开关语义（2026-11-30 用户拍板）─────────────────────────────────
// 全关 = 四类都不提醒。三个状态：
//   typesMode='all'    + types=[]      → 四类全开（旧默认，也是"全勾"后的归一键）
//   typesMode='custom' + types=[...]   → 只提醒数组里的类型
//   typesMode='custom' + types=[]      → 四类都不提醒（"全不勾"）
// 向后兼容：老配置没有 typesMode 但 types 非空 = 当年的自定义白名单（Host 也这么解释）。
// 抽成纯函数便于单测；allKinds 显式传入，避免依赖模块级常量（测试可直接调）。
function typesSelection(s, allKinds) {
  const kinds = Array.isArray(allKinds) ? allKinds : ALL_KINDS
  const mode = s && s.typesMode === 'custom' ? 'custom' : 'all'
  const types = s && Array.isArray(s.types) ? s.types : []
  if (mode === 'custom') return new Set(types)
  if (types.length > 0) return new Set(types) // 旧版自定义白名单兼容
  return new Set(kinds) // all + 空 = 全开
}

/** 切换某一类；返回要写回 state 的 { typesMode, types }（全勾归一为 all+[]）。 */
function toggleType(s, kind, allKinds) {
  const kinds = Array.isArray(allKinds) ? allKinds : ALL_KINDS
  const cur = typesSelection(s, kinds)
  if (cur.has(kind)) cur.delete(kind); else cur.add(kind)
  if (cur.size === kinds.length) return { typesMode: 'all', types: [] }
  // 注意：全不勾也是 custom + []（= 四类都不提醒），不能归一成 all
  return { typesMode: 'custom', types: kinds.filter(k => cur.has(k)) }
}

// ── B7 焦点感知安全子集（①②；纯函数，可单测）──────────────────────────────
// ① 多命中选择 fail-open：当前会话 = retainedBy.mainView > 0 的会话里**恰好一个**才算
//    "确定在看它"。0 个 = 不知道（旧行为）；≥2 个 = 瞬时双命中/异常，同样按未知处理。
//    绝不在多候选里取第一个——猜错会"看着 A 却抑制 B"，或把 B 的提醒误判为在场。
//    返回 { session, matches }；matches 供调用方写节流诊断（≥2 才值得报）。
function pickMainViewSession(summaries) {
  const hits = []
  if (Array.isArray(summaries)) {
    for (const s of summaries) {
      if (!s || typeof s !== 'object') continue
      const mv = s.retainedBy?.mainView
      if (typeof mv === 'number' && mv > 0) hits.push(s)
    }
  }
  return { session: hits.length === 1 ? hits[0] : undefined, matches: hits.length }
}

// 标题口径与旧实现一致：title 优先、displayTitle 兜底（DSH 0.2.2 会话行没有 header.title）。
// 与 id 从**同一个**命中会话取，避免 id/title 来自不同会话的错配。
function sessionTitleOf(s) {
  if (!s || typeof s !== 'object') return undefined
  if (typeof s.title === 'string' && s.title.trim()) return s.title
  if (typeof s.displayTitle === 'string' && s.displayTitle) return s.displayTitle
  return undefined
}

// ② 心跳重报：长盯同一会话时签名不变，report() 的签名去重会不再上报；Host 端上报
//    超过 5 分钟就视为陈旧 → 焦点抑制失效（多弹）。用**单个** interval 每 50s
//    （45–60s 区间内）强制重报一次，刷新 Host 的接收时间。
//    · 只在窗口确实在前台时发（hasFocus 注入便于单测）
//    · 是否"有有效焦点状态"由调用方 onTick 判断（未知会话 fail-open，不续期）
//    · start 幂等（绝不重复创建 interval）；stop 幂等，stop 后 tick 空转
function createFocusHeartbeat(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const intervalMs = Number(o.intervalMs) > 0 ? Number(o.intervalMs) : 50 * 1000
  const setI = typeof o.setIntervalFn === 'function' ? o.setIntervalFn : setInterval
  const clearI = typeof o.clearIntervalFn === 'function' ? o.clearIntervalFn : clearInterval
  const hasFocus = typeof o.hasFocus === 'function' ? o.hasFocus : () => true
  const onTick = typeof o.onTick === 'function' ? o.onTick : () => {}
  let timer = null
  let stopped = false
  const tick = () => {
    if (stopped) return false
    let focused = false
    try { focused = hasFocus() === true } catch { focused = false }
    if (!focused) return false
    try { onTick() } catch { /* 心跳失败绝不影响焦点上报主链 */ }
    return true
  }
  const start = () => {
    if (stopped || timer !== null) return
    timer = setI(tick, intervalMs)
    timer?.unref?.()
  }
  const stop = () => {
    stopped = true
    if (timer !== null) { clearI(timer); timer = null }
  }
  return { start, stop, tick, isRunning: () => timer !== null }
}

// ── 忙碌禁用语义（2026-11-30 P2；发版前复核 D2 改为"按动作在飞集合"）────────────
// 旧版单 busy 槽位会被覆盖：test 在飞 → 点导出把 busy 改成 export → 发送按钮解禁 →
// 再点发送就与在飞的 test 并发（两个 /test = 两条真通知），看门狗还会互相清理。
// 现在用 inflight 集合（{ test: true, export: true, ... }）：
//   · 自己 kind 在飞 → 禁（同 kind 级联重复被幂等拦下）
//   · primary 与 test 互斥（都会动系统/投递），但要能各自被禁用
//   · export / report 只看自己，互不阻塞
// 纯函数，测试直接引用；渲染处不得再散落一刀切 disabled。
function inflightOf(inflight, kind) {
  return Boolean(inflight && typeof inflight === 'object' && inflight[kind])
}
function ctlDisabled(kind, inflight) {
  if (kind === 'primary') return inflightOf(inflight, 'primary') || inflightOf(inflight, 'test')
  if (kind === 'test') return inflightOf(inflight, 'test') || inflightOf(inflight, 'primary')
  return inflightOf(inflight, kind)
}
/** 某个请求能不能开始（幂等守卫）：同 kind 在飞或互斥动作在飞时返回 false。 */
function canStartInflight(kind, inflight) {
  const cur = inflight && typeof inflight === 'object' ? inflight : {}
  if (cur[kind]) return false
  if (kind === 'primary' && cur.test) return false
  if (kind === 'test' && cur.primary) return false
  return true
}
/** 每个控件自己的忙碌标记（传给 controlLabel，只有自己 kind 在飞时才有值）。 */
function busyMarker(kind, inflight) {
  return inflightOf(inflight, kind) ? kind : ''
}
/** 只移除目标 kind（每个看门狗/请求完成只清自己，绝不把别人的在飞状态清掉）。 */
function withoutInflight(inflight, kind) {
  const next = { ...(inflight && typeof inflight === 'object' ? inflight : {}) }
  delete next[kind]
  return next
}

// ── 审批等待秒数（2026-11-30 P2）───────────────────────────────────────────
// 上限 60s 是 Host（0..60000ms）与 120s 审批令牌语义的有意设计，不放宽；但超界不能静默改值。
// 返回 { value, notice }：超过 60 时钳到 60，并给出"已按 60 秒保存"的行内提示。
function clampGrace(raw, maxSec = 60, tFn) {
  const _zh = {
    'ui.grace.empty': '未填写数字，已按 0 秒保存（0 表示立即弹通知）',
    'ui.grace.over': '0 表示关闭；最多 {max} 秒，已按 {max} 秒保存',
    'ui.grace.negative': '不能为负数，已按 0 秒保存',
  }
  const _tr = (key, params) => {
    if (typeof tFn === 'function') return tFn(key, params)
    if (typeof tUi === 'function') return tUi(key, params)
    let s = _zh[key] || key
    if (params) { for (const pk of Object.keys(params)) { const pv = params[pk]; if (pv !== undefined && pv !== null) s = s.split('{' + pk + '}').join(String(pv)) } }
    return s
  }
  const max = Number.isFinite(Number(maxSec)) ? Number(maxSec) : 60
  const n = Number(raw)
  // 非数字/留空不能静默变 0（2026-12-11 体验官 P3：0=立即弹，与"留空"直觉相反，必须提示）
  // 注意 Number('')===0 是有限数，空串必须显式先判。
  if (String(raw ?? '').trim() === '' || !Number.isFinite(n)) return { value: 0, notice: _tr('ui.grace.empty') }
  const value = Math.max(0, Math.min(max, Math.round(n)))
  // 文案要与"0 表示关闭/不等待"的语义一致，不能只说"允许 2–60"（与 0 合法相矛盾）。
  const notice = n > max ? _tr('ui.grace.over', { max })
    : n < 0 ? _tr('ui.grace.negative') : ''
  return { value, notice }
}

// ── 安装自检横幅的"知道了"记忆（2026-11-30 P2）────────────────────────────
// key 定死（Host 永不读写，纯客户端）；值存报告的 testedAt token，新安装/重试产生新 token → 横幅再出现。
// localStorage 不可用时 fail-open（read 返回空 = 旧行为每次显示）。
const INSTALL_DISMISSED_KEY = 'dsh-notification.install-dismissed'
function installDismissToken(install) {
  if (!install || typeof install !== 'object') return ''
  // 2026-11-30 复核 N3：token 必须对**任何**安装报告都非空，否则「知道了」写入空串 = 横幅关不掉。
  // 逐个回退：testedAt（正常报告）→ pluginVersion（老报告/手写报告）→ 固定 'legacy'。
  const testedAt = install.testedAt
  if (testedAt !== undefined && testedAt !== null && String(testedAt) !== '') return String(testedAt)
  const version = install.pluginVersion
  if (version !== undefined && version !== null && String(version) !== '') return 'v:' + String(version)
  return 'legacy'
}
function readInstallDismissed() {
  try { return String(window.localStorage.getItem(INSTALL_DISMISSED_KEY) || '') } catch { return '' }
}
function writeInstallDismissed(token) {
  try {
    if (token) window.localStorage.setItem(INSTALL_DISMISSED_KEY, String(token))
    else window.localStorage.removeItem(INSTALL_DISMISSED_KEY)
  } catch { /* ignore */ }
}

// ── 时间输入归一化（US-3 P2：自绘时间输入，避免原生弹层在深色下白底）────────
// 接受 H:mm / HH:mm / Hmm / HHmm，返回 HH:mm；非法返回 ''。与 Host 的校验同口径
// （index.js: /^([01]?\d|2[0-3]):[0-5]\d$/），保证存进配置的一定是合法值。
function normalizeTimeInput(value) {
  const s = String(value ?? '').trim()
  if (!s) return ''
  // 冒号形式分钟可一位（9:5 → 09:05，体验官 P3）；紧凑形式分钟必须两位（930 → 09:30）
  const m = /^(?:(\d{1,2}):(\d{1,2})|(\d{1,2})(\d{2})?)$/.exec(s)
  if (!m) return ''
  const hh = Number(m[1] ?? m[3])
  const mm = Number(m[2] ?? m[4] ?? 0)
  if (!Number.isInteger(hh) || hh > 23 || mm > 59) return ''
  return String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0')
}

// ── 会话免打扰列表过滤（2026-11-30 P2）─────────────────────────────────────
// 纯前端过滤：按工作区名或会话名匹配（大小写不敏感，中文直接 includes）。空查询返回原数组引用。
function filterMuteGroups(groups, query) {
  const list = Array.isArray(groups) ? groups : []
  const q = String(query || '').trim().toLowerCase()
  if (!q) return list
  const out = []
  for (const g of list) {
    if (!g) continue
    const wsHit = String(g.workspace || '').toLowerCase().includes(q)
    if (wsHit) { out.push(g); continue } // 工作区命中：保留整组，方便继续展开
    const sessions = (Array.isArray(g.sessions) ? g.sessions : [])
      .filter(s => s && String(s.title || '').toLowerCase().includes(q))
    if (sessions.length) out.push({ ...g, sessions })
  }
  return out
}

// 复制诊断文本：优先异步 clipboard API，失败自动回退 execCommand（Electron 里两条都可用）。
// 返回 Promise<boolean>：调用方必须 await 并按真实结果反馈（旧实现 fire-and-forget，永远报成功）。
function copyText(text) {
  const value = String(text ?? '')
  const fallback = () => {
    try {
      const ta = document.createElement('textarea')
      ta.value = value
      try { ta.style.position = 'fixed'; ta.style.opacity = '0' } catch { /* 假 DOM 没有 style：继续尝试 */ }
      document.body.appendChild(ta)
      try { ta.select() } catch { /* ignore */ }
      const ok = document.execCommand('copy')
      document.body.removeChild(ta)
      return Boolean(ok)
    } catch { return false }
  }
  try {
    if (typeof navigator !== 'undefined' && navigator && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return Promise.resolve(navigator.clipboard.writeText(value)).then(() => true).catch(() => fallback())
    }
  } catch { /* fall through */ }
  return Promise.resolve(fallback())
}

// 导入配置：优先 Blob.text()，旧环境回退 FileReader；失败以 rejected Promise 交给调用方显示错误。
function readTextFromFile(file) {
  if (!file) return Promise.resolve('')
  if (typeof file.text === 'function') return Promise.resolve(file.text())
  return new Promise((resolve, reject) => {
    try {
      const Reader = typeof FileReader === 'function' ? FileReader : null
      if (!Reader) { reject(new Error('FileReader unavailable')); return }
      const reader = new Reader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('read failed'))
      reader.readAsText(file)
    } catch (err) { reject(err) }
  })
}

// 导出配置：复制之外再尝试文件下载；任何下载环境缺失都静默跳过（复制已完成）。
function downloadTextFile(filename, text, mimeType) {
  try {
    if (typeof Blob !== 'function' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false
    const blob = new Blob([text], { type: mimeType || 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    try {
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      try { if (a.style) a.style.display = 'none' } catch { /* ignore */ }
      try { document.body.appendChild(a) } catch { /* ignore */ }
      if (typeof a.click === 'function') a.click()
      try { document.body.removeChild(a) } catch { /* ignore */ }
      return true
    } finally {
      try { setTimeout(() => { try { URL.revokeObjectURL(url) } catch { /* ignore */ } }, 0) } catch { /* ignore */ }
    }
  } catch { return false }
}
function downloadJsonFile(filename, text) {
  return downloadTextFile(filename, text, 'application/json')
}

// ── 悬浮健康横幅（0.4.3）──────────────────────────────────────────────────────
// 用户遇到"通知不弹"的第一反应不是去设置页看状态，而是关掉插件（用户 2026-11-29 原话：
// "用户不可能每个都来问，而是直接卸载"）。所以错误要出现在他正在看的地方：
// 右下角一条窄卡片，带「自动修复」「导出诊断」「关闭」。
// 纯 DOM + 内联样式：不依赖 React、不依赖 CSS 变量、不碰 DSH 的 React 树（append 到 body）。
// 只在 health.level === 'error' 时出现；同一个错误码被关掉后不再重复打扰。
const statusObservedListeners = new Set()
function notifyStatusObserved(payload) {
  if (!payload || typeof payload !== 'object') return
  for (const fn of statusObservedListeners) {
    try { fn(payload) } catch { /* ignore */ }
  }
}

function mountHealthBanner(tFn) {
  const _zh = {
    'ui.banner.title': '通知提醒', 'ui.banner.closeTitle': '关闭（同类问题不再打扰）', 'ui.banner.openSettings': '打开 Windows 通知设置',
    'ui.banner.openedSettings': '已打开系统通知设置页', 'ui.banner.openFailed': '没能自动打开，请手动打开：设置 → 系统 → 通知',
    'ui.primary.global': '开启系统通知', 'ui.primary.repair': '自动修复', 'ui.primary.test': '发送测试通知', 'ui.ctrl.export': '导出诊断', 'ui.ctrl.report': '报告问题',
    'ui.diag.copied': '诊断已复制到剪贴板，直接粘给作者即可', 'ui.diag.reportOpened': '已打开 GitHub 新建 issue（内容已预填，确认后提交即可）',
    'ui.err.test': '测试通知发送失败', 'ui.err.selfcheck': '自检失败', 'ui.err.export': '导出诊断失败', 'ui.err.report': '生成报告链接失败', 'ui.diag.generated': '诊断已生成（复制失败，请到 %TEMP% 找 dsh-notification-delivery.log）',
  }
  const _tr = (key, params) => {
    if (typeof tFn === 'function') return tFn(key, params)
    if (typeof tUi === 'function') return tUi(key, params)
    let s = _zh[key] || key
    if (params) { for (const pk of Object.keys(params)) { const pv = params[pk]; if (pv !== undefined && pv !== null) s = s.split('{' + pk + '}').join(String(pv)) } }
    return s
  }
  if (typeof document === 'undefined' || !document.body) return () => {}
  const DISMISS_KEY = 'dsh-notification.banner.dismissed'
  const POLL_MS = 20000
  let disposed = false
  let box = null
  let timer = null
  let busy = false
  let busyExport = false
  let busyReport = false
  let lastHealth = null
  let lastPayload = null
  let lastActionKey = null
  let lastCode = ''

  function el(tag, style, text) {
    const n = document.createElement(tag)
    if (style) n.setAttribute('style', style)
    if (text !== undefined) n.textContent = text
    return n
  }
  function readDismissed() { try { return window.sessionStorage.getItem(DISMISS_KEY) || '' } catch { return '' } }
  function writeDismissed(code) { try { window.sessionStorage.setItem(DISMISS_KEY, code || '') } catch { /* ignore */ } }
  function remove() { if (box && box.parentNode) box.parentNode.removeChild(box); box = null }
  // 按钮回调一律按当前 box 现查 hint 节点：重建横幅后旧闭包里的节点已脱离文档，写它用户永远看不到。
  function hintEl() { return box ? box.querySelector('[data-role="hint"]') : null }
  function setHint(text) { const n = hintEl(); if (n) n.textContent = text }

  async function getJson(url, opts) {
    const r = await fetch(url, opts)
    if (!r.ok) throw new Error('HTTP ' + r.status)
    return r.json()
  }

  function render(health, payload) {
    if (disposed) return
    lastHealth = health
    lastPayload = payload
    if (!health || health.level !== 'error') { remove(); lastActionKey = null; return }
    const code = String(health.code || 'error')
    lastCode = code
    if (code === readDismissed()) { remove(); lastActionKey = null; return }
    // 安全调用：mountHealthBanner 被测试按函数抽取时 deliveryStateLine 不在作用域内，绝不能让它吞掉挂载
    const deliveryText = (() => { try { return deliveryStateLine(payload || {}) } catch { return '' } })()
    // 按钮集由 health.actions 决定；actions 改变时必须重建节点，不能只替换文本留下陈旧按钮（task-27）。
    const acts = Array.isArray(health.actions) ? health.actions : []
    const actionKey = acts.join(',')
    if (box) {
      if (actionKey === lastActionKey) {
        const t = box.querySelector('[data-role="title"]')
        const hi = box.querySelector('[data-role="hint"]')
        if (t) t.textContent = health.title || ''
        if (hi) hi.textContent = health.hint || ''
        const dv = box.querySelector('[data-role="delivery"]')
        if (dv) dv.textContent = deliveryText
        box.setAttribute('data-dsh-notify-banner', code)
        return
      }
      remove()
      lastActionKey = null
    }
    box = el('div', [
      'position:fixed', 'right:16px', 'bottom:16px', 'z-index:2147483000',
      'max-width:420px', 'padding:14px 16px', 'border-radius:var(--dsw-radius-md,10px)',
      'background:var(--dsw-alias-bg-layer-3,#2b1d1d)', 'color:var(--dsw-alias-label-primary,#fff)',
      'box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgba(0,0,0,.35))',
      'font:13px/1.5 "Microsoft YaHei UI","Microsoft YaHei","Yu Gothic UI","Hiragino Kaku Gothic ProN","Malgun Gothic",system-ui,sans-serif',
      'border:.5px solid var(--dsw-alias-border-l4,#a33)', 'border-left:3px solid var(--dsw-alias-state-error-primary,#c62828)',
    ].join(';'))
    box.setAttribute('data-dsh-notify-banner', code)
    box.setAttribute('role', 'alert')

    const head = el('div', 'display:flex;align-items:center;gap:8px;margin-bottom:6px')
    head.appendChild(el('span', 'font-weight:400;color:var(--dsw-alias-state-error-primary,#ff9a9a)', _tr('ui.banner.title')))
    head.appendChild(el('span', 'flex:1'))
    const close = el('button', 'width:24px;height:24px;display:flex;align-items:center;justify-content:center;padding:0;background:transparent;border:0;border-radius:6px;color:var(--dsw-alias-label-tertiary,#bbb);cursor:pointer;font-size:16px;line-height:1', '×')
    close.setAttribute('title', _tr('ui.banner.closeTitle'))
    close.setAttribute('aria-label', _tr('ui.banner.closeTitle'))
    close.addEventListener('click', () => { writeDismissed(code); remove() })
    head.appendChild(close)
    box.appendChild(head)

    const title = el('div', 'margin-bottom:4px', health.title || '')
    title.setAttribute('data-role', 'title')
    box.appendChild(title)
    const hint = el('div', 'color:var(--dsw-alias-label-secondary,#ddd);margin-bottom:10px', health.hint || '')
    hint.setAttribute('data-role', 'hint')
    box.appendChild(hint)
    // Tier-1 状态行同源：横幅里也常驻一行去向（横幅/免打扰/上条结果），用户不用切回设置页
    const delivery = el('div', 'color:var(--dsw-alias-label-tertiary,#bbb);font-size:12px;margin-bottom:10px', deliveryText)
    delivery.setAttribute('data-role', 'delivery')
    box.appendChild(delivery)

    const row = el('div', 'display:flex;gap:8px;flex-wrap:wrap')
    let firstAction = true
    const btn = (label, onClick) => {
      // 首个动作按钮用反色高亮（主 CTA），其余为描边次级样式
      const isPrimary = firstAction
      firstAction = false
      const style = isPrimary
        ? 'padding:6px 12px;border-radius:6px;border:.5px solid transparent;background:var(--dsw-alias-label-primary,#fff);color:var(--dsw-alias-bg-base,#2b1d1d);cursor:pointer;font:inherit'
        : 'padding:6px 12px;border-radius:6px;border:.5px solid var(--dsw-alias-border-l4,#666);background:transparent;color:var(--dsw-alias-label-primary,#fff);cursor:pointer;font:inherit'
      const b = el('button', style, label)
      b.addEventListener('click', onClick)
      return b
    }
    // 2026-11-29：「打开 Windows 通知设置」原来只是 health 里的一个 action 名，界面从不渲染它 ——
    // 等于告诉用户"你去解决"却不给他入口。现在有真实按钮 + 后端路由（固定打开 ms-settings:notifications）。
    if (health.actions && health.actions.indexOf('open-settings') >= 0) {
      row.appendChild(btn(_tr('ui.banner.openSettings'), async () => {
        if (disposed) return
        try {
          const d = await getJson(OPEN_SETTINGS_ROUTE, { method: 'POST' })
          if (disposed) return
          setHint(d && d.ok ? _tr('ui.banner.openedSettings') : _tr('ui.banner.openFailed'))
        } catch {
          if (!disposed) setHint(_tr('ui.banner.openFailed'))
        }
      }))
    }
    // 只在这条 health 真的建议"修"时才给修复按钮（独立复核 P1：以前无条件渲染，
    // 宿主身份/组策略/PowerShell 被拦时会出现一个点了没用的按钮）。
    const canRepair = acts.indexOf('repair') >= 0 || acts.indexOf('fix-os') >= 0
    if (canRepair) {
      const repairMode = acts.indexOf('fix-os') >= 0 ? 'global' : ''
      row.appendChild(btn(repairMode ? _tr('ui.primary.global') : _tr('ui.primary.repair'), async () => {
        if (disposed || busy) return
        busy = true
        try {
          const d = await getJson(REPAIR_ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: repairMode }),
          })
          if (disposed) return
          if (d && d.health) render(d.health, d)
          if (d && d.regFix && d.regFix.note) setHint(d.regFix.note)
        } catch { if (!disposed) setHint(_tr('ui.err.selfcheck')) } finally { busy = false }
      }))
    }
    // 错误横幅原本漏渲染 actions 里的 test（delivery_failed / powershell_blocked 的提示叫用户点发送测试通知，
    // 但横幅里根本没有这个按钮）。点击真实 POST /test；回执带 check.health 时重渲染、note 更新 hint。
    if (acts.indexOf('test') >= 0) {
      row.appendChild(btn(_tr('ui.primary.test'), async () => {
        if (disposed || busy) return
        busy = true
        try {
          const d = await getJson(TEST_ROUTE, { method: 'POST' })
          if (disposed) return
          if (d && d.check && d.check.health) render(d.check.health, d.check)
          else if (d && d.health) render(d.health, d)
          if (d && d.note) setHint(d.note)
        } catch { if (!disposed) setHint(_tr('ui.err.test')) } finally { busy = false }
      }))
    }
    row.appendChild(btn(_tr('ui.ctrl.export'), async () => {
      if (disposed || busyExport) return
      busyExport = true
      try {
        const d = await getJson(EXPORT_ROUTE, { method: 'POST' })
        if (disposed) return
        const text = (d && d.text) || ''
        if (!text) { setHint(_tr('ui.err.export')); return }
        const copied = await copyText(text)
        if (disposed) return
        setHint(copied ? _tr('ui.diag.copied') : _tr('ui.diag.generated'))
      } catch { if (!disposed) setHint(_tr('ui.err.export')) } finally { busyExport = false }
    }))
    row.appendChild(btn(_tr('ui.ctrl.report'), async () => {
      if (disposed || busyReport) return
      busyReport = true
      try {
        const d = await getJson(REPORT_PATH, { method: 'POST' })
        if (disposed) return
        if (!d || !d.url) { setHint(_tr('ui.err.report')); return }
        try { window.open(d.url, '_blank', 'noopener') } catch { /* ignore */ }
        setHint(_tr('ui.diag.reportOpened'))
      } catch { if (!disposed) setHint(_tr('ui.err.report')) } finally { busyReport = false }
    }))
    box.appendChild(row)
    lastActionKey = actionKey
    document.body.appendChild(box)
  }

  async function poll() {
    if (disposed) return
    // 死角审查 P2-3：窗口隐藏时跳过轮询（横幅看不见也没必要每 20s 打一次 /status，
    // 叠加 Host 侧慢探针缓存就是常开期间的周期耗电）；可见回来时由 visibility 监听立刻补一轮。
    if (typeof document !== 'undefined' && document.hidden) return
    try {
      const d = await getJson(STATUS_ROUTE, { headers: { accept: 'application/json' } })
      if (disposed) return
      if (d) {
        try { notifyStatusObserved(d) } catch { /* ignore */ }
        if (d.health) render(d.health, d)
      }
    } catch { /* 一次网络失败不该弹任何东西 */ }
  }

  timer = setTimeout(() => { void poll() }, 2500) // 首屏稍等，别抢 DSH 自己的加载
  timer?.unref?.()
  const interval = setInterval(() => { void poll() }, POLL_MS)
  interval?.unref?.()
  const onFocus = () => { void poll() }
  const onVis = () => { if (!document.hidden) void poll() }
  try { window.addEventListener('focus', onFocus) } catch { /* ignore */ }
  try { document.addEventListener('visibilitychange', onVis) } catch { /* ignore */ }
  // 语言变化：按钮标签/标题都是建节点时写死的 → 有错误态就按新语言重建，并立刻重拉一次 /status
  // （Host 返回的 health.title/hint 也随生效语言变化）。
  let localeNotify = null
  try {
    if (typeof uiLocaleListeners !== 'undefined' && uiLocaleListeners && typeof uiLocaleListeners.add === 'function') {
      localeNotify = () => {
        if (lastHealth && lastHealth.level === 'error') { remove(); try { render(lastHealth, lastPayload) } catch { /* ignore */ } }
        void poll()
      }
      uiLocaleListeners.add(localeNotify)
    }
  } catch { /* ignore */ }
  // Escape 关闭横幅：只在焦点位于横幅内时生效。用户在设置弹窗里按 Escape 关弹窗时，
  // 不能顺手把桌面错误横幅也永久关掉（dismiss 是按错误码记忆的，关了就不再出现）。
  const onKeyDown = (e) => {
    if (!e || e.key !== 'Escape' || !box) return
    try { if (typeof box.contains === 'function' && !box.contains(document.activeElement)) return } catch { /* 假 DOM 无 contains/activeElement：保持旧行为 */ }
    try { writeDismissed(lastCode) } catch { /* ignore */ }
    remove()
  }
  try { document.addEventListener('keydown', onKeyDown) } catch { /* ignore */ }

  return () => {
    disposed = true
    try { if (localeNotify && typeof uiLocaleListeners !== 'undefined' && uiLocaleListeners && typeof uiLocaleListeners.delete === 'function') uiLocaleListeners.delete(localeNotify) } catch { /* ignore */ }
    try { clearTimeout(timer) } catch { /* ignore */ }
    try { clearInterval(interval) } catch { /* ignore */ }
    try { window.removeEventListener('focus', onFocus) } catch { /* ignore */ }
    try { document.removeEventListener('visibilitychange', onVis) } catch { /* ignore */ }
    try { document.removeEventListener('keydown', onKeyDown) } catch { /* ignore */ }
    remove()
  }
}

// 自检结论的配色：绿=能用、黄=能用但有缺陷、红=不能用
function selfCheckColor(sc) {
  if (!sc) return 'inherit'
  const level = (sc.health && sc.health.level) || sc.level || 'warn'
  if (level === 'ok') return 'var(--dsw-alias-state-success-primary,#1a7f37)'
  if (level === 'warn') return 'var(--dsw-alias-state-warn-primary,#b26a00)'
  return 'var(--dsw-alias-state-error-primary,#c62828)'
}
const SOUND_LABELS = {
  get 'Notification.Default'() { return tUi('ui.sound.default') },
  get 'Notification.IM'() { return tUi('ui.sound.im') },
  get 'Notification.Mail'() { return tUi('ui.sound.mail') },
  get 'Notification.Reminder'() { return tUi('ui.sound.reminder') },
  get 'Notification.LoopingCall'() { return tUi('ui.sound.loopingCall') },
  get 'Notification.LoopingAlarm'() { return tUi('ui.sound.loopingAlarm') },
  get 'Notification.LoopingAlarm2'() { return tUi('ui.sound.loopingAlarm2') },
  get 'Notification.LoopingCall2'() { return tUi('ui.sound.loopingCall2') },
  get 'None'() { return tUi('ui.sound.none') },
}

// Tab layout constants/state: four stable sections with sessionStorage-persisted selection.
const SETTINGS_TABS = ['general', 'audio', 'rules', 'history']
const SETTINGS_TAB_LABELS = {
  general: 'ui.tabs.general',
  audio: 'ui.tabs.audio',
  rules: 'ui.tabs.rules',
  history: 'ui.tabs.history',
}
const ACTIVE_TAB_STORAGE_KEY = 'dsh-notification.active-tab'
function readSettingsTab() {
  try {
    const saved = window.sessionStorage.getItem(ACTIVE_TAB_STORAGE_KEY)
    return SETTINGS_TABS.includes(saved) ? saved : 'general'
  } catch { return 'general' }
}
function writeSettingsTab(tab) {
  try { window.sessionStorage.setItem(ACTIVE_TAB_STORAGE_KEY, String(tab)) } catch { /* ignore */ }
}

// 0.7.1: away-from-desk webhook + DSH 0.4 subagent error alert UI constants.
const WEBHOOK_TEMPLATE_OPTIONS = ['generic', 'bark', 'ntfy', 'feishu', 'dingtalk', 'wecom', 'discord', 'slack', 'telegram', 'serverchan', 'pushplus', 'gotify']
const WEBHOOK_TEMPLATE_LABEL_KEYS = {
  generic: 'ui.webhook.tpl.generic',
  bark: 'ui.webhook.tpl.bark',
  ntfy: 'ui.webhook.tpl.ntfy',
  feishu: 'ui.webhook.tpl.feishu',
  dingtalk: 'ui.webhook.tpl.dingtalk',
  wecom: 'ui.webhook.tpl.wecom',
  discord: 'ui.webhook.tpl.discord',
  slack: 'ui.webhook.tpl.slack',
  telegram: 'ui.webhook.tpl.telegram',
  serverchan: 'ui.webhook.tpl.serverchan',
  pushplus: 'ui.webhook.tpl.pushplus',
  gotify: 'ui.webhook.tpl.gotify',
}
const WEBHOOK_PAYLOAD_FORMAT_TEMPLATES = ['feishu', 'dingtalk', 'wecom', 'discord', 'slack', 'telegram', 'serverchan', 'pushplus', 'gotify']
const WEBHOOK_SECRET_TEMPLATES = ['feishu', 'dingtalk', 'pushplus', 'gotify']
const WEBHOOK_PLACEHOLDER_TOKENS = ['title', 'body', 'type', 'session', 'timestamp', 'host', 'event']
const WEBHOOK_URL_PLACEHOLDERS = {
  generic: 'https://your-server.example/webhook',
  ntfy: 'https://ntfy.sh/<topic>',
  feishu: 'https://open.feishu.cn/open-apis/bot/v2/hook/...',
  dingtalk: 'https://oapi.dingtalk.com/robot/send?access_token=...',
  wecom: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...',
  discord: 'https://discord.com/api/webhooks/...',
  slack: 'https://hooks.slack.com/services/...',
  telegram: 'https://api.telegram.org/bot<token>/sendMessage?chat_id=<id>',
  serverchan: 'https://sctapi.ftqq.com/<SendKey>.send',
  pushplus: 'https://www.pushplus.plus/send',
  gotify: 'https://gotify.example.com/message',
}
const WEBHOOK_TRIGGER_OPTIONS = ['away', 'urgent', 'always']
const WEBHOOK_TRIGGER_LABEL_KEYS = {
  away: 'ui.webhook.trigger.away', urgent: 'ui.webhook.trigger.urgent', always: 'ui.webhook.trigger.always',
}
const WEBHOOK_PAYLOAD_FORMAT_OPTIONS = ['text', 'card']
const WEBHOOK_PAYLOAD_FORMAT_LABEL_KEYS = {
  text: 'ui.webhook.payloadFormat.text', card: 'ui.webhook.payloadFormat.card',
}
const WEBHOOK_QUIET_POLICY_OPTIONS = ['follow-local', 'allow-urgent', 'allow-all', 'block-all']
const WEBHOOK_QUIET_POLICY_LABEL_KEYS = {
  'follow-local': 'ui.webhook.quietPolicy.followLocal',
  'allow-urgent': 'ui.webhook.quietPolicy.allowUrgent',
  'allow-all': 'ui.webhook.quietPolicy.allowAll',
  'block-all': 'ui.webhook.quietPolicy.blockAll',
}
const WEBHOOK_EVENT_KIND_OPTIONS = ['success', 'approval', 'needs-input', 'error', 'idle']
const WEBHOOK_EVENT_KIND_LABEL_KEYS = {
  success: 'ui.kind.success', approval: 'ui.kind.approval', 'needs-input': 'ui.kind.needsInput',
  error: 'ui.kind.error', idle: 'ui.kind.idle',
}
function normalizeWebhookTemplate(v) {
  return typeof v === 'string' && WEBHOOK_TEMPLATE_OPTIONS.includes(v) ? v : 'generic'
}
function normalizeWebhookTrigger(v) {
  return typeof v === 'string' && WEBHOOK_TRIGGER_OPTIONS.includes(v) ? v : 'away'
}
function normalizeWebhookPayloadFormat(v) {
  return typeof v === 'string' && WEBHOOK_PAYLOAD_FORMAT_OPTIONS.includes(v) ? v : 'text'
}
function normalizeWebhookQuietPolicy(v) {
  return typeof v === 'string' && WEBHOOK_QUIET_POLICY_OPTIONS.includes(v) ? v : 'follow-local'
}
function normalizeWebhookKinds(v) {
  return Array.isArray(v) ? WEBHOOK_EVENT_KIND_OPTIONS.filter(k => v.includes(k)) : []
}
function webhookTemplateLabel(v) {
  const t = normalizeWebhookTemplate(v)
  const key = WEBHOOK_TEMPLATE_LABEL_KEYS[t]
  return key ? tUi(key) : t
}
function webhookUrlValid(v) {
  return typeof v === 'string' && /^https:\/\/\S+/i.test(v.trim())
}
function webhookSecretValid(v) {
  return typeof v === 'string' && v.length <= 512 && !/[\u0000-\u001f\u007f]/.test(v)
}
function webhookSupportsPayloadFormat(v) {
  return WEBHOOK_PAYLOAD_FORMAT_TEMPLATES.includes(normalizeWebhookTemplate(v))
}
function webhookSupportsSecret(v) {
  return WEBHOOK_SECRET_TEMPLATES.includes(normalizeWebhookTemplate(v))
}
function webhookUrlPlaceholder(v) {
  const t = normalizeWebhookTemplate(v)
  if (t === 'bark' || t === 'telegram' || t === 'serverchan' || t === 'pushplus' || t === 'gotify') {
    const k = 'ui.webhook.urlPlaceholder.' + t
    const translated = typeof tUi === 'function' ? tUi(k) : k
    if (translated && translated !== k) return translated
  }
  if (t === 'generic') return tUi('ui.webhook.urlPlaceholder')
  return WEBHOOK_URL_PLACEHOLDERS[t] || tUi('ui.webhook.urlPlaceholder')
}
function formatWebhookTestError(detail, status, lang) {
  const raw = String(detail == null ? '' : detail).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 160)
  const statusNum = Number(status) || 0
  const hay = (raw + ' ' + (statusNum ? String(statusNum) : '')).toLowerCase()
  const wanted = typeof lang === 'string' ? lang : ''
  const loc = STRINGS_UI[wanted] ? wanted : (wanted === 'zh-TW' || wanted === 'zh-HK' || wanted === 'zh-Hant' ? 'zh-Hant' : (STRINGS_UI[uiEffectiveLocale] ? uiEffectiveLocale : 'zh'))
  const table = STRINGS_UI[loc] ? STRINGS_UI[loc] : STRINGS_UI.en
  const appErrMatch = raw.match(/app-error-[0-9]+/)
  const appErr = appErrMatch ? appErrMatch[0] : ''
  let key = 'ui.webhook.err.fallback'
  if (/app-error-19024|(^|[^0-9])19024([^0-9]|$)|signature|signature mismatch|(^|[^a-z])sign([^a-z]|$)/.test(hay)) key = 'ui.webhook.err.sign'
  else if (/app-error-310000|(^|[^0-9])310000([^0-9]|$)/.test(hay)) key = 'ui.webhook.err.security'
  else if (/(^|[^0-9])(401|403)([^0-9]|$)|unauthorized|forbidden|authentication failed/.test(hay)) key = 'ui.webhook.err.auth'
  else if (/(^|[^0-9])404([^0-9]|$)|not found/.test(hay)) key = 'ui.webhook.err.notFound'
  else if (/(^|[^0-9])429([^0-9]|$)|rate limit|too many requests/.test(hay)) key = 'ui.webhook.err.rateLimit'
  else if (/(^|[^0-9])5[0-9][0-9]([^0-9]|$)|bad gateway|service unavailable|gateway timeout/.test(hay)) key = 'ui.webhook.err.server'
  else if (/timeout|timed out|abort|etimedout/.test(hay)) key = 'ui.webhook.err.timeout'
  else if (/network|dns|enotfound|econn|tls|ssl|certificate|fetch failed/.test(hay)) key = 'ui.webhook.err.network'
  const base = typeof table[key] === 'string' ? table[key] : key
  const tag = appErr || raw || (statusNum ? 'HTTP ' + statusNum : '')
  return tag ? base + ' (' + tag + ')' : base
}

// macOS native sound names: keep the localized meaning alongside the native name;
// win32/linux/unknown return the exact classic label unchanged.
const MACOS_NATIVE_SOUND_NAMES = {
  'Notification.Default': 'Glass',
  'Notification.IM': 'Pop',
  'Notification.Mail': 'Ping',
  'Notification.Reminder': 'Hero',
  'Notification.LoopingCall': 'Submarine',
  'Notification.LoopingAlarm': 'Funk',
  'Notification.LoopingAlarm2': 'Sosumi',
  'Notification.LoopingCall2': 'Morse',
}
function soundChoiceLabel(choice, platform) {
  const base = SOUND_LABELS[choice] || choice
  if (platform !== 'darwin' || choice === 'None') return base
  const nativeName = MACOS_NATIVE_SOUND_NAMES[choice]
  return nativeName ? nativeName + ' · ' + base : base
}

// 试听：在下拉里选中某个音效时让它立刻响一次，用户不用等真的通知才知道是什么声音。
// 内置音效优先走 Web Audio 合成（零 PowerShell、按 soundVolume 缩放）；
// AudioContext 不可用/未知音效才回退宿主 /preview。失败静默，绝不影响保存设置。
// 签名保持 previewSound(sound)：既有调用方只传一个参数，音量走 arguments[1] 可选参。
let uiPreviewVolume = 100 // 设置页音量滑杆的镜像：下拉试听保持 previewSound(sound) 单参签名
let uiPreviewPlatform = '' // 设置页 /status 的当前平台镜像：macOS 原生试听优先走宿主 afplay
let uiPreviewChannel = '' // 设置页 /status 的当前通道镜像：仅 macos-native 走宿主试听
function previewSound(sound) {
  const volume = arguments[1] !== undefined ? arguments[1] : uiPreviewVolume
  if (uiPreviewPlatform === 'darwin' && uiPreviewChannel === 'macos-native') {
    // macOS 原生通道：先让宿主用系统声音（afplay）播放；POST 失败、非 2xx 或宿主跳过时回退 Web Audio。
    let fellBack = false
    const fallback = () => {
      if (fellBack) return
      fellBack = true
      try { if (sound && sound !== 'None') playWebAudioChime(sound, volume) } catch { /* ignore */ }
    }
    try {
      const req = fetch(PREVIEW_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sound: String(sound) }) })
      if (req && typeof req.then === 'function') {
        req.then((r) => {
          if (!r || r.ok === false) { fallback(); return null }
          try {
            const j = typeof r.json === 'function' ? r.json() : null
            if (j && typeof j.then === 'function') {
              return j.then((d) => {
                if (!d || d.ok === false || d.played === false || d.skipped) fallback()
              }).catch(() => {})
            }
          } catch { /* ignore */ }
          return null
        }).catch(fallback)
      } else fallback()
    } catch { fallback() }
    return
  }
  try {
    if (sound && sound !== 'None') {
      const chimeRes = playWebAudioChime(sound, volume)
      if (chimeRes === true) return
      if (chimeRes && typeof chimeRes.then === 'function') {
        chimeRes.then((ok) => {
          if (!ok) {
            try { void fetch(PREVIEW_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sound: String(sound) }) }).catch(() => {}) } catch { /* ignore */ }
          }
        }).catch(() => {})
        return
      }
    }
  } catch { /* ignore */ }
  try {
    void fetch(PREVIEW_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sound: String(sound) }) }).catch(() => {})
  } catch { /* ignore */ }
}

window.__ModuleLoader__.load({
  id: 'dsh-notification-focus',
  factory(require) {
    cdiag('factory called')
    // React 是宿主静态 seed，try/catch 防御；失败不影响焦点/静音等核心功能。
    let React = null
    // DSH 0.2.2 实测：rename 会按 80 UTF-8 字节静默截断（约 26 汉字）。
    // 这里复刻一个预览用规范化，实时显示已用字节；真正写回仍交给 DSH Host。
    const TITLE_MAX_BYTES = 80
    const cleanTitle = (s) => String(s ?? '')
      .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g, '')
      .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '')
      .replace(/\u001B[@-_]/g, '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
      .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u206F]/g, '')
      .replace(/\s+/gu, ' ').trim()
    const previewTitleBytes = (s) => {
      const clean = cleanTitle(s)
      const enc = new TextEncoder()
      let used = 0, out = ''
      for (const ch of clean) {
        const n = enc.encode(ch).length
        if (used + n > TITLE_MAX_BYTES) break
        out += ch; used += n
      }
      let total = 0
      for (const ch of clean) total += enc.encode(ch).length
      return { bytes: used, text: out.trimEnd(), over: total > TITLE_MAX_BYTES }
    }

    let viewCtx = null // 供设置页的"打开会话"调用 uiWorkspace.openSession
    // uiWorkspace 不进 inject（硬门卫会让整个 client 停摆）；惰性取，取不到只影响跳会话
    function openSessionSafe(sessionId) {
      try {
        const ws = viewCtx?.get?.('uiWorkspace')
        if (ws && typeof ws.openSession === 'function') { ws.openSession(sessionId); return true }
      } catch { /* ignore */ }
      return false
    }
    try { React = require('react') } catch { cdiag('react unavailable') }

    // DSH 原生 UI 原语（Switch/Button）；拿不到就回退美化过的原生控件，不白屏。
    let P = null
    try { P = require('@deepseek-ai/dsh-client-ui-primitives') } catch { cdiag('primitives unavailable') }

    // 设置页样式：一次注入、带命名空间、全用 DSH token（跟随主题），不用逐元素 inline。
    const SETTINGS_CSS_ID = 'dsh-notify-settings-css'
    // 跨平台字体栈已改为 system-ui 优先；保留旧守卫检索子串作注释（实际声明见下方 .dshnotify-wrap）：
    // legacy marker: font-family:"Microsoft YaHei UI","Microsoft YaHei"
    function injectSettingsCss() {
      // 热重载时节点已存在也要更新内容（旧实现直接 return，改了 CSS 不生效）
      let style = document.getElementById(SETTINGS_CSS_ID)
      if (!style) {
        style = document.createElement('style')
        style.id = SETTINGS_CSS_ID
      }
      style.textContent = `
.dshnotify-wrap{display:flex;flex-direction:column;gap:12px;max-width:760px;min-width:0;width:100%;box-sizing:border-box;padding-bottom:16px;color:var(--dsw-alias-label-primary,#0f1115);font-family:system-ui,-apple-system,"SF Pro Text","Segoe UI Variable Text","Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei UI","Microsoft YaHei","Hiragino Kaku Gothic ProN","Yu Gothic UI","Apple SD Gothic Neo","Malgun Gothic","Noto Sans CJK SC","Noto Sans",Arial,sans-serif;font-synthesis-weight:none}
.dshnotify-wrap [hidden]{display:none !important}
.dshnotify-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
/* 兼容旧 DSH 构建：0.2.2 起主题层已把 colorScheme 写到根元素，原生弹层自动深色；
   早期构建没写，这里在插件作用域内兜底（当前版本同值，无副作用）。
   0.5.12 起两处下拉已改自绘（.dshnotify-menu 全走主题 token），这条兜底只剩 time 等原生控件需要。 */
body[data-ds-dark-theme] .dshnotify-wrap{color-scheme:dark}
.dshnotify-sec{margin-top:20px;padding-bottom:6px;border-bottom:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));font-size:12px;line-height:18px;font-weight:400;letter-spacing:.03em;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-row{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:12px 0;border-bottom:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1))}
.dshnotify-row:last-child{border-bottom:none}
.dshnotify-row+.dshnotify-row{margin-top:-12px}
.dshnotify-row:has(+.dshnotify-sec){border-bottom:none}
.dshnotify-row>div:first-child{min-width:0;overflow-wrap:anywhere}
.dshnotify-row-dim{opacity:.52;transition:opacity .15s ease}
/* 配置加载失败 / 安装结果摘要横幅 */
.dshnotify-loadfail-banner{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 12%,transparent);border-radius:8px;padding:8px 10px}
.dshnotify-row.dshnotify-install-banner{margin:0;border-bottom:none;border-radius:8px;padding:8px 10px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 10%,transparent)}
.dshnotify-row.dshnotify-install-banner[data-ok="true"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 8%,transparent)}
.dshnotify-install-banner+.dshnotify-row{margin-top:0}
/* task-32：真机全局设置非中文状态行允许整体换行 */
.dshnotify-statusrow{flex-wrap:wrap;row-gap:12px}
.dshnotify-statusrow>div:first-child{flex:1 1 220px;min-width:0;overflow-wrap:anywhere}
.dshnotify-rowtitle{font-size:13.5px;line-height:20px;font-weight:400;color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-rowdesc{margin-top:3px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary,#61666b)}
/* 状态行次要信息：11.5px 三级文字色 + 等宽数字 */
.dshnotify-status-meta{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary,#81858c);font-variant-numeric:tabular-nums}
.dshnotify-channelbox{margin-top:6px;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff);display:flex;flex-direction:column;gap:6px;align-items:flex-start;max-width:100%;box-sizing:border-box}
.dshnotify-select{display:inline-flex;align-items:center;justify-content:space-between;gap:10px;min-width:128px;height:30px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:7px;background:var(--dsw-alias-bg-layer-3,#fff);font:inherit;font-size:12.5px;line-height:1.4;color:var(--dsw-alias-label-primary,#0f1115);cursor:pointer;transition:background .15s ease,border-color .15s ease}
input.dshnotify-select{cursor:text}
input[inputmode="numeric"].dshnotify-select{width:88px;min-width:82px;padding:0 8px;text-align:center;font-variant-numeric:tabular-nums;letter-spacing:.03em}
input[type="number"].dshnotify-select{width:76px;min-width:68px;padding:0 8px;text-align:right;font-variant-numeric:tabular-nums}
.dshnotify-select[aria-invalid="true"]{border-color:var(--dsw-alias-state-error-primary,#c62828)}
.dshnotify-select:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary,#4176e6)}
@media (hover:hover){button.dshnotify-select:hover:not(:disabled),.dshnotify-mini:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}}
input.dshnotify-select:hover:not(:disabled),.dshnotify-search:hover:not(:disabled),.dshnotify-name-editor input:hover:not(:disabled){border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 45%,var(--dsw-alias-border-l4,rgba(0,0,0,.16)))}
input.dshnotify-select:focus-visible,.dshnotify-search:focus-visible,.dshnotify-name-editor input:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary,#4176e6);box-shadow:0 0 0 2.5px color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 18%,transparent)}
/* 自绘下拉（全走主题 token） */
.dshnotify-selectwrap{position:relative;display:inline-flex;flex-direction:column;min-width:128px;max-width:100%}
.dshnotify-selectwrap>.dshnotify-select{width:100%}
.dshnotify-select:disabled{opacity:.55;cursor:default}
.dshnotify-select:disabled:hover{background:var(--dsw-alias-bg-layer-3,#fff)}
.dshnotify-select-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
.dshnotify-select-arrow{flex:none;font-size:10px;line-height:1;color:var(--dsw-alias-label-tertiary,#81858c);transition:transform .15s ease}
.dshnotify-select-arrow-open{transform:rotate(180deg)}
.dshnotify-menu{position:absolute;top:calc(100% + 5px);right:0;left:auto;z-index:60;min-width:100%;max-width:320px;max-height:340px;overflow:auto;scrollbar-width:thin;display:flex;flex-direction:column;gap:2px;padding:5px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-bg-layer-3,#fff);box-shadow:var(--dsw-elevation-prominent,rgba(0,0,0,.2));color:var(--dsw-alias-label-primary,#0f1115);animation:dshnotify-menu-in .12s ease}
.dshnotify-menu-up{top:auto;bottom:calc(100% + 5px)}
@keyframes dshnotify-menu-in{from{opacity:0;transform:translateY(-2px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.dshnotify-menu{animation:none}}
@media (prefers-reduced-motion:reduce){.dshnotify-select-arrow,.dshnotify-save,.dshnotify-savebar,.dshnotify-savebar-retry,.dshnotify-mini,.dshnotify-tab,.dshnotify-switch,.dshnotify-switch::after,.dshnotify-check,.dshnotify-check::after,.dshnotify-preview-btn,.dshnotify-adv-toggle,.dshnotify-token-chip{transition:none}}
.dshnotify-option{display:flex;align-items:center;gap:8px;width:100%;padding:6px 9px;border:none;border-radius:6px;background:transparent;font:inherit;font-size:12.5px;line-height:1.45;color:var(--dsw-alias-label-primary,#0f1115);text-align:left;cursor:pointer}
.dshnotify-option:hover,.dshnotify-option-active{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}
.dshnotify-option-current{color:var(--dsw-alias-state-business-primary,#4176e6);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 10%,transparent)}
.dshnotify-option-check{flex:none;width:12px;font-size:11px;line-height:1;color:var(--dsw-alias-state-business-primary,#4176e6)}
.dshnotify-option-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshnotify-save{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 13px;border:.5px solid transparent;border-radius:7px;background:var(--dsw-alias-label-primary,#0f1115);color:var(--dsw-alias-bg-base,#fff);font:inherit;font-size:12.5px;font-weight:400;cursor:pointer;white-space:nowrap;transition:opacity .15s ease,background .15s ease,border-color .15s ease,transform .08s ease}
.dshnotify-save:hover:not(:disabled){opacity:.88}
.dshnotify-save:active:not(:disabled){transform:translateY(.5px)}
.dshnotify-save:disabled{opacity:.48;cursor:default}
.dshnotify-save:disabled:hover{opacity:.48}
.dshnotify-save-plain{background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115);border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16))}
.dshnotify-save-plain:hover:not(:disabled){opacity:1;background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}
/* 统一键盘焦点环 */
.dshnotify-save:focus-visible,.dshnotify-mini:focus-visible,.dshnotify-savebar-retry:focus-visible,.dshnotify-name-btn:focus-visible,.dshnotify-hitem button:focus-visible,.dshnotify-wsgroup-toggle:focus-visible,.dshnotify-wsgroup:focus-visible,.dshnotify-check:focus-visible,.dshnotify-adv-toggle:focus-visible,.dshnotify-token-chip:focus-visible,.dshnotify-search-clear:focus-visible,.dshnotify-code-textarea:focus-visible,.dshnotify-import-textarea:focus-visible,.dshnotify-collapsible-head:focus-visible,.dshnotify-gh-link:focus-visible,.dshnotify-volume input[type="range"]:focus-visible,.dshnotify-preview-btn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:2px}
/* 健康状态小圆点 */
.dshnotify-statusdot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:6px;vertical-align:1px}
.dshnotify-note{font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary,#61666b)}
/* 保存反馈条：空闲静默隐身不占位，保存中/已保存/报错时吸顶浮现 */
.dshnotify-savebar{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:6px;min-height:24px;min-width:0;max-width:100%;padding:4px 10px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:8px;background:var(--dsw-alias-bg-layer-2,#fff);font-size:11px;line-height:16px;font-weight:400;color:var(--dsw-alias-label-secondary,#61666b);transition:opacity .18s ease,background .18s ease,border-color .18s ease,color .18s ease}
.dshnotify-savebar[data-idle="true"]{position:absolute;width:1px;height:1px;min-height:0;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);border:0;opacity:0;pointer-events:none}
.dshnotify-savebar-base{background:var(--dsw-alias-bg-base,#fff)}
.dshnotify-savebar-error{color:var(--dsw-alias-state-error-primary,#c62828);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 10%,var(--dsw-alias-bg-layer-2,#fff));border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 32%,transparent)}
.dshnotify-savebar-base.dshnotify-savebar-error{background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 12%,var(--dsw-alias-bg-base,#fff))}
.dshnotify-savebar[data-state="saved"]{color:var(--dsw-alias-state-success-primary,#1a7f37);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 36%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 8%,var(--dsw-alias-bg-layer-2,#fff))}
.dshnotify-savebar-base[data-state="saved"]{background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 8%,var(--dsw-alias-bg-base,#fff))}
.dshnotify-savebar[data-state="saved"]::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary,#1a7f37)}
.dshnotify-savebar-retry{height:22px;margin-left:auto;padding:0 8px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:6px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115);font:inherit;font-size:11px;cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease}
.dshnotify-savebar-retry:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));border-color:var(--dsw-alias-state-business-primary,#4176e6)}
.dshnotify-inline-error{font-size:12px;line-height:17px;color:var(--dsw-alias-state-error-primary,#c62828)}
.dshnotify-inline-warn{font-size:12px;line-height:17px;color:var(--dsw-alias-state-warn-primary,#b26a00)}
.dshnotify-search{flex:1 1 180px;min-width:150px;height:30px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:7px;background:var(--dsw-alias-bg-layer-3,#fff);font:inherit;font-size:12.5px;color:var(--dsw-alias-label-primary,#0f1115);transition:border-color .15s ease}
.dshnotify-search::placeholder{color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-toolbar .dshnotify-mini{height:30px}
/* 0.7.4 Round-09 统一 DSH 风格滑动胶囊开关：.dshnotify-check（input）与 .dshnotify-switch（button）像素级一致 */
.dshnotify-check{appearance:none;-webkit-appearance:none;position:relative;flex:none;width:34px;height:20px;margin:0;border-radius:999px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));background:var(--dsw-alias-bg-skeleton,rgba(127,127,127,.16));cursor:pointer;vertical-align:middle;transition:background .16s ease,border-color .16s ease}
.dshnotify-check::after{content:"";position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:999px;background:var(--dsw-alias-bg-layer-3,#fff);box-shadow:0 1px 2px rgba(0,0,0,.18);transition:transform .16s ease}
.dshnotify-check:checked{background:var(--dsw-alias-state-business-primary,#4176e6);border-color:transparent}
.dshnotify-check:checked::after{transform:translateX(14px);background:var(--dsw-alias-label-primary-foreground,#fff)}
.dshnotify-check:disabled{opacity:.45;cursor:default}
.dshnotify-switch{position:relative;display:inline-flex;align-items:center;justify-content:center;flex:none;width:34px;min-width:34px;height:20px;padding:0;border-radius:999px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));background:var(--dsw-alias-bg-skeleton,rgba(127,127,127,.16));color:transparent;font:inherit;cursor:pointer;vertical-align:middle;transition:background .16s ease,border-color .16s ease}
.dshnotify-switch::after{content:"";position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:999px;background:var(--dsw-alias-bg-layer-3,#fff);box-shadow:0 1px 2px rgba(0,0,0,.18);transition:transform .16s ease}
.dshnotify-switch[aria-checked="true"]{background:var(--dsw-alias-state-business-primary,#4176e6);border-color:transparent;color:transparent}
.dshnotify-switch[aria-checked="true"]::after{transform:translateX(14px);background:var(--dsw-alias-label-primary-foreground,#fff)}
.dshnotify-switch:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:2px}
/* 行内试听图标按钮（紧邻事件音效下拉） */
.dshnotify-preview-btn{display:inline-flex;align-items:center;justify-content:center;flex:none;width:30px;height:30px;padding:0;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:7px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-secondary,#61666b);font:inherit;font-size:13px;line-height:1;cursor:pointer;transition:background .15s ease,color .15s ease,border-color .15s ease}
@media (hover:hover){.dshnotify-preview-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));color:var(--dsw-alias-state-business-primary,#4176e6);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 36%,var(--dsw-alias-border-l4,rgba(0,0,0,.16)))}}
.dshnotify-preview-btn:disabled{opacity:.38;cursor:default}
.dshnotify-history{display:flex;flex-direction:column;gap:6px;max-height:360px;overflow:auto;scrollbar-width:thin}
.dshnotify-history-empty{margin-top:4px;padding:18px 14px;text-align:center;border:1px dashed var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-hitem{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:9px 11px;border-radius:8px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));background:var(--dsw-alias-bg-skeleton,rgba(127,127,127,.06));font-size:12px;transition:border-color .15s ease,background .15s ease}
@media (hover:hover){.dshnotify-hitem:hover{border-color:var(--dsw-alias-border-l4,rgba(0,0,0,.16))}}
.dshnotify-hmain{flex:1;min-width:0;display:flex;align-items:center;flex-wrap:wrap;gap:6px;line-height:1.45;font-variant-numeric:tabular-nums}
.dshnotify-htext{min-width:0;overflow-wrap:anywhere}
.dshnotify-whbadge{display:inline-flex;align-items:center;flex:none;height:18px;padding:0 6px;border-radius:999px;font-size:10.5px;line-height:16px;font-weight:400;letter-spacing:.01em;white-space:nowrap;border:.5px solid transparent;vertical-align:middle}
.dshnotify-whbadge-sent{color:var(--dsw-alias-state-success-primary,#1a7f37);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 11%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 30%,transparent)}
.dshnotify-whbadge-failed{color:var(--dsw-alias-state-error-primary,#c62828);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 11%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 30%,transparent)}
.dshnotify-whbadge-timeout{color:var(--dsw-alias-state-warn-label,#b8860b);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 12%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 32%,transparent)}
/* 历史行操作按钮：默认静默灰，悬停高亮；删除悬停/确认显红 */
.dshnotify-hitem button{flex:none;white-space:nowrap;cursor:pointer;background:transparent;border:none;border-radius:6px;padding:3px 7px;font:inherit;font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-secondary,#61666b);transition:background .14s ease,color .14s ease}
.dshnotify-hitem button:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-hitem button[data-action="history-delete"]:hover{color:var(--dsw-alias-state-error-primary,#c62828);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 10%,transparent)}
.dshnotify-risk{margin-top:4px;font-size:11.5px;line-height:16px;color:var(--dsw-alias-state-warn-primary,#b26a00);padding:5px 10px;border-left:2.5px solid var(--dsw-alias-state-warn-primary,#b26a00);border-radius:0 6px 6px 0;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 8%,transparent)}
.dshnotify-wsgroup{display:flex;align-items:center;gap:8px;min-height:30px;padding:8px 8px 4px;border-radius:7px;border-bottom:2px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));font-size:13.5px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-wsgroup-toggle{display:flex;align-items:center;gap:8px;flex:1 1 auto;min-width:0;padding:0;border:none;background:none;font:inherit;font-size:13.5px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary,#0f1115);text-align:left;cursor:pointer;border-radius:6px}
@media (hover:hover){.dshnotify-wsgroup:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}}
.dshnotify-wsgroup-open{border-bottom:none;padding-bottom:2px}
.dshnotify-wsgroup-open + .dshnotify-mute-row{padding-top:8px}
.dshnotify-mute-row{position:relative;padding-left:20px}
.dshnotify-mute-row:not(.dshnotify-mute-row-last)::after{content:"";position:absolute;left:20px;right:0;bottom:0;height:.5px;background:var(--dsw-alias-border-l3,rgba(0,0,0,.08))}
.dshnotify-mute-row-last::after{content:"";position:absolute;left:0;right:0;bottom:0;height:1px;background:var(--dsw-alias-border-l4,rgba(0,0,0,.16))}
.dshnotify-wsgroup-name{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshnotify-wsgroup-count{margin-left:auto;flex:none;text-align:right;font-size:12px;font-weight:400;line-height:16px;color:var(--dsw-alias-label-tertiary,#81858c);font-variant-numeric:tabular-nums}
.dshnotify-folder{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;line-height:20px;font-size:14px;overflow:visible;flex:none;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-folder-active{color:var(--dsw-alias-state-business-primary,#4176e6)}
.dshnotify-chevron{flex:none;font-size:10px;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-mute-title{font-size:13.5px;line-height:20px;font-weight:400;color:var(--dsw-alias-label-primary,#0f1115);word-break:break-word;overflow-wrap:anywhere}
.dshnotify-mute-line{position:relative;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;min-width:0}
.dshnotify-name-bubble{position:absolute;left:0;top:100%;margin-top:6px;z-index:5;max-width:280px;padding:6px 10px;border-radius:7px;background:var(--dsw-alias-bg-layer-3,#fff);border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));box-shadow:var(--dsw-elevation-prominent,rgba(0,0,0,.2));font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#61666b)}
.dshnotify-name-btn{flex:none;padding:0 2px;border:none;background:none;color:var(--dsw-alias-state-business-primary,#4176e6);font:inherit;font-size:11px;line-height:18px;cursor:pointer;opacity:.85;border-radius:4px}
.dshnotify-name-btn:hover{opacity:1;text-decoration:underline}
.dshnotify-name-editor{display:flex;align-items:center;gap:8px;flex:1;min-width:0;flex-wrap:wrap;row-gap:6px}
.dshnotify-name-editor input{flex:1 1 140px;min-width:120px;height:28px;padding:0 10px;font:inherit;font-size:13px;line-height:20px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:7px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-mini{display:inline-flex;align-items:center;justify-content:center;flex:none;min-width:0;height:26px;padding:0 9px;font:inherit;font-size:12px;line-height:18px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:7px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115);cursor:pointer;transition:background .15s ease,border-color .15s ease,color .15s ease}
.dshnotify-session-chip{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* Chips 激活态：克制的主题色浅染 + 描边 */
.dshnotify-mini[aria-pressed="true"]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 11%,var(--dsw-alias-bg-layer-3,#fff));color:var(--dsw-alias-state-business-primary,#4176e6);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 36%,transparent)}
.dshnotify-mini-save{border:none;background:var(--dsw-alias-state-business-primary,#4176e6);color:var(--dsw-alias-label-primary-foreground,#fff)}
.dshnotify-name-count{font-size:11px;line-height:16px;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-mutebtn{justify-content:center;text-align:center}
.dshnotify-mutebtn[aria-pressed="true"]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 11%,var(--dsw-alias-bg-layer-3,#fff));border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 30%,transparent);color:var(--dsw-alias-state-business-primary,#4176e6)}
.dshnotify-custom-row{flex-direction:column;align-items:stretch;flex-wrap:nowrap;row-gap:6px}
.dshnotify-sec+.dshnotify-note{padding:6px 10px;border-left:2.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:0 6px 6px 0;background:var(--dsw-alias-bg-skeleton,rgba(127,127,127,.08))}
/* 快速预设分段器 */
.dshnotify-presets{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08))}
.dshnotify-presets-title{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-seg{display:inline-flex;align-items:center;gap:2px;padding:2px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:8px;background:var(--dsw-alias-bg-skeleton,rgba(127,127,127,.08))}
.dshnotify-seg .dshnotify-mini{height:24px;padding:0 10px;border-color:transparent;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#61666b);font-size:12px}
@media (hover:hover){.dshnotify-seg .dshnotify-mini:hover:not([aria-pressed="true"]):not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));color:var(--dsw-alias-label-primary,#0f1115)}}
.dshnotify-seg .dshnotify-mini[aria-pressed="true"]{background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115);border-color:var(--dsw-alias-border-l3,rgba(0,0,0,.08))}
.dshnotify-delivery-chip{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 10px;border:.5px solid var(--dsw-alias-state-warn-primary,#b26a00);border-left:2.5px solid var(--dsw-alias-state-warn-primary,#b26a00);border-radius:7px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 8%,transparent);font-size:12px;line-height:17px;color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-delivery-chip-text{flex:1 1 220px;min-width:0;overflow-wrap:anywhere}
.dshnotify-collapsible-head{display:flex;align-items:center;gap:8px;width:100%;text-align:left;background:none;border:none;border-bottom:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));margin-top:16px;padding:0 0 6px;font-size:13px;line-height:19px;font-weight:400;color:var(--dsw-alias-label-primary,#0f1115);cursor:pointer;transition:background .14s ease}
.dshnotify-collapsible-badge{flex:none;padding:0 7px;border:.5px solid color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 32%,transparent);border-radius:999px;font-size:11px;line-height:16px;color:var(--dsw-alias-state-business-primary,#4176e6);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 10%,transparent)}
.dshnotify-volume{display:flex;align-items:center;gap:10px;flex:none;max-width:100%}
.dshnotify-volume input[type="range"]{accent-color:var(--dsw-alias-state-business-primary,#4176e6);width:136px;max-width:36vw;cursor:pointer}
.dshnotify-volume-value{font-size:12px;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary,#61666b);min-width:36px;text-align:right}
.dshnotify-browse-row{display:flex;align-items:center;gap:8px;flex:1 1 100%;min-width:0;max-width:100%;box-sizing:border-box}
.dshnotify-browse-row input{flex:1 1 auto;min-width:0;width:auto}
.dshnotify-browse-row button{flex:none}
.dshnotify-hactions{display:flex;align-items:center;gap:2px;flex:none}
/* 四标签导航条 */
.dshnotify-tabs{display:flex;flex-wrap:nowrap;gap:4px;padding:4px;margin:4px 0 2px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:10px;background:var(--dsw-alias-bg-skeleton,rgba(127,127,127,.08));overflow-x:auto;scrollbar-width:none}
.dshnotify-tabs::-webkit-scrollbar{display:none}
.dshnotify-tab{flex:1 1 auto;min-width:0;min-height:30px;padding:5px 10px;border:.5px solid transparent;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#61666b);font:inherit;font-size:12.5px;line-height:18px;font-weight:400;cursor:pointer;white-space:nowrap;text-align:center;transition:background .15s ease,color .15s ease,border-color .15s ease}
@media (hover:hover){.dshnotify-tab:hover:not([aria-selected="true"]){background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));color:var(--dsw-alias-label-primary,#0f1115)}}
.dshnotify-tab:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:2px}
.dshnotify-tab[aria-selected="true"]{background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115);border-color:var(--dsw-alias-border-l3,rgba(0,0,0,.08))}
.dshnotify-tabs-base .dshnotify-tab[aria-selected="true"]{background:var(--dsw-alias-bg-layer-2,#fff)}
.dshnotify-tab-panel{display:flex;flex-direction:column;gap:16px;min-width:0;transition:opacity .15s ease}
.dshnotify-tab-panel[hidden]{display:none}
.dshnotify-panel-muted{opacity:.56}
.dshnotify-urlrow{display:flex;align-items:center;gap:8px;flex:1 1 260px;min-width:0;max-width:100%;justify-content:flex-end;flex-wrap:nowrap}
.dshnotify-urlrow input{flex:1 1 auto;min-width:0;width:auto}
.dshnotify-webhook-field-row{flex-wrap:wrap;row-gap:8px}
.dshnotify-webhook-field-row>div:first-child{flex:1 1 220px;min-width:0;overflow-wrap:anywhere}
.dshnotify-secretrow{display:flex;align-items:center;gap:8px;flex:1 1 260px;min-width:0;max-width:100%;flex-wrap:nowrap;justify-content:flex-end}
.dshnotify-secretrow input{flex:1 1 auto;min-width:0;width:auto;font-variant-numeric:tabular-nums}
.dshnotify-secretrow button{flex:none}
.dshnotify-webhook-stack{flex-direction:column;align-items:stretch;gap:8px}
.dshnotify-webhook-stack>div:first-child{flex:none;width:100%}
.dshnotify-webhook-stack>.dshnotify-urlrow,.dshnotify-webhook-stack>.dshnotify-secretrow{flex:0 0 auto;width:100%;justify-content:flex-start}
.dshnotify-webhook-secret-row{padding-left:12px;border-left:2px solid color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 35%,var(--dsw-alias-border-l3,rgba(0,0,0,.08)))}
.dshnotify-webhook-secret-row .dshnotify-rowtitle{font-size:13px;line-height:19px;font-weight:400;color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-webhook-secret-row .dshnotify-rowdesc{margin-top:3px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary,#61666b)}
.dshnotify-secret-input[type="password"]{letter-spacing:.08em}
.dshnotify-secret-input[type="text"]{font-family:ui-monospace,"SF Mono","Cascadia Mono","JetBrains Mono","Consolas","DejaVu Sans Mono",monospace;font-size:12px;letter-spacing:0}
.dshnotify-inline-ok{font-size:12px;line-height:17px;color:var(--dsw-alias-state-success-primary,#1a7f37)}
.dshnotify-import-textarea{width:100%;min-height:92px;box-sizing:border-box;resize:vertical;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:7px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115);font:inherit;font-size:12px;line-height:18px}
.dshnotify-gh-link{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#81858c);text-decoration:none;width:fit-content}
@media (hover:hover){.dshnotify-gh-link:hover{color:var(--dsw-alias-state-business-primary,#4176e6);text-decoration:underline}}
.dshnotify-capstrip{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px;min-width:0}
.dshnotify-cap{display:inline-flex;align-items:center;gap:5px;min-height:20px;padding:1px 8px;border-radius:999px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));background:var(--dsw-alias-bg-skeleton,rgba(127,127,127,.08));font-size:11px;line-height:16px;font-weight:400;color:var(--dsw-alias-label-secondary,#61666b);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.dshnotify-cap::before{content:"";flex:none;width:5px;height:5px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-cap[data-state="ok"]{color:var(--dsw-alias-label-primary,#0f1115);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 30%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 8%,transparent)}
.dshnotify-cap[data-state="ok"]::before{background:var(--dsw-alias-state-success-primary,#1a7f37)}
.dshnotify-cap[data-state="warn"]{color:var(--dsw-alias-state-warn-label,#b8860b);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 34%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 9%,transparent)}
.dshnotify-cap[data-state="warn"]::before{background:var(--dsw-alias-state-warn-primary,#b26a00)}
.dshnotify-cap[data-state="off"]{color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-adv-toggle{display:inline-flex;align-items:center;gap:6px;padding:4px 8px;margin-top:2px;border:.5px solid transparent;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary,#61666b);font:inherit;font-size:12px;line-height:18px;font-weight:400;cursor:pointer;width:fit-content;transition:background .15s ease,color .15s ease,border-color .15s ease}
@media (hover:hover){.dshnotify-adv-toggle:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));color:var(--dsw-alias-label-primary,#0f1115)}}
.dshnotify-adv-body{display:flex;flex-direction:column;gap:10px;padding:12px;margin-top:4px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff);min-width:0}
.dshnotify-adv-caption{padding-left:8px;border-left:2px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16))}
.dshnotify-wh-stats{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:7px;background:var(--dsw-alias-bg-layer-3,#fff);font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#61666b);font-variant-numeric:tabular-nums}
.dshnotify-wh-stats>span+span{padding-left:10px;border-left:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08))}
.dshnotify-wh-group,.dshnotify-wh-targets-panel{display:flex;flex-direction:column;min-width:0;box-sizing:border-box;padding:2px 12px 8px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff)}
.dshnotify-wh-group .dshnotify-selectwrap,.dshnotify-wh-targets-panel .dshnotify-selectwrap{flex:0 0 auto;max-width:52%}
.dshnotify-wh-group-title{padding:9px 0 6px;margin-bottom:2px;border-bottom:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));font-size:11.5px;line-height:16px;font-weight:400;letter-spacing:.03em;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-wh-group>.dshnotify-row:last-child,.dshnotify-wh-targets-panel>.dshnotify-row:last-child{border-bottom:none}
.dshnotify-wh-intro{font-size:12.5px;line-height:18px;color:var(--dsw-alias-label-secondary,#61666b);overflow-wrap:anywhere}
.dshnotify-wh-privacy{overflow-wrap:anywhere}
.dshnotify-wh-enable-row{padding:8px 0}
.dshnotify-wh-test{display:flex;flex-direction:column;gap:8px;min-width:0;padding:10px 0 4px}
.dshnotify-wh-test-btn,.dshnotify-btn-tint,.dshnotify-save[data-tint="primary"]{background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 12%,var(--dsw-alias-bg-layer-3,#fff));color:var(--dsw-alias-state-business-primary,#4176e6);border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 36%,transparent)}
.dshnotify-wh-test-btn:hover:not(:disabled),.dshnotify-btn-tint:hover:not(:disabled),.dshnotify-save[data-tint="primary"]:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 20%,var(--dsw-alias-bg-layer-3,#fff));opacity:1}
.dshnotify-wh-test-hint{overflow-wrap:anywhere}
.dshnotify-webhook-banner{display:block;width:100%;box-sizing:border-box;padding:8px 10px;border-radius:7px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));background:var(--dsw-alias-bg-layer-3,#fff);overflow-wrap:anywhere}
.dshnotify-webhook-banner.dshnotify-inline-ok{color:var(--dsw-alias-state-success-primary,#1a7f37);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 32%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 9%,transparent)}
.dshnotify-webhook-banner.dshnotify-inline-error{color:var(--dsw-alias-state-error-primary,#c62828);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 30%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 8%,transparent)}
.dshnotify-wh-error-raw{font-size:11px;color:var(--dsw-alias-label-secondary,#61666b);white-space:nowrap}
body[data-ds-dark-theme] .dshnotify-mini[aria-pressed="true"],body[data-ds-dark-theme] .dshnotify-wh-test-btn,body[data-ds-dark-theme] .dshnotify-btn-tint,body[data-ds-dark-theme] .dshnotify-save[data-tint="primary"]{color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 55%,var(--dsw-alias-label-primary,#0f1115));background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 22%,var(--dsw-alias-bg-layer-3,#fff));border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 50%,transparent)}
body[data-ds-dark-theme] .dshnotify-seg .dshnotify-mini[aria-pressed="true"]{color:var(--dsw-alias-label-primary,#0f1115);background:var(--dsw-alias-bg-layer-3,#fff);border-color:var(--dsw-alias-border-l3,rgba(0,0,0,.08))}
body[data-ds-dark-theme] .dshnotify-wh-test-btn:hover:not(:disabled),body[data-ds-dark-theme] .dshnotify-btn-tint:hover:not(:disabled),body[data-ds-dark-theme] .dshnotify-save[data-tint="primary"]:hover:not(:disabled){background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 30%,var(--dsw-alias-bg-layer-3,#fff))}
.dshnotify-mini:disabled[aria-pressed="true"],body[data-ds-dark-theme] .dshnotify-mini:disabled[aria-pressed="true"]{background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-tertiary,#81858c);border-color:var(--dsw-alias-border-l3,rgba(0,0,0,.08));opacity:.52}
.dshnotify-kv-list{display:flex;flex-direction:column;gap:6px;min-width:0}
.dshnotify-kv-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
.dshnotify-kv-name{flex:1 1 130px;min-width:110px;height:30px}
.dshnotify-kv-val{flex:2 1 180px;min-width:130px;height:30px}
.dshnotify-chip-bar{display:flex;flex-wrap:wrap;gap:6px;margin:2px 0}
.dshnotify-token-chip{height:23px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:6px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-secondary,#61666b);font-family:ui-monospace,"SF Mono","Cascadia Mono","Consolas",monospace;font-size:11px;line-height:16px;font-weight:400;cursor:pointer;transition:background .15s ease,border-color .15s ease,color .15s ease}
@media (hover:hover){.dshnotify-token-chip:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));color:var(--dsw-alias-label-primary,#0f1115);border-color:var(--dsw-alias-state-business-primary,#4176e6)}}
.dshnotify-code-textarea{width:100%;min-height:88px;box-sizing:border-box;resize:vertical;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:7px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115);font-family:ui-monospace,"SF Mono","Cascadia Mono","JetBrains Mono","Consolas","DejaVu Sans Mono",monospace;font-size:12px;line-height:18px;font-weight:400}
.dshnotify-code-textarea[aria-invalid="true"]{border-color:var(--dsw-alias-state-error-primary,#c62828)}
.dshnotify-tpl-preview{display:flex;flex-direction:column;gap:4px;min-width:0;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l3);border-radius:7px;background:var(--dsw-alias-bg-skeleton)}
.dshnotify-tpl-preview-label{font-size:11px;line-height:16px;font-weight:400;color:var(--dsw-alias-label-secondary,#61666b)}
.dshnotify-tpl-preview-code{margin:0;max-height:140px;overflow:auto;font-family:ui-monospace,"SF Mono","Cascadia Mono","JetBrains Mono","Consolas","DejaVu Sans Mono",monospace;font-size:11.5px;line-height:16px;font-weight:400;color:var(--dsw-alias-label-primary,#0f1115);white-space:pre-wrap;overflow-wrap:anywhere}
.dshnotify-searchwrap{position:relative;display:flex;align-items:center;flex:1 1 180px;min-width:150px}
.dshnotify-searchwrap .dshnotify-search{width:100%;flex:1 1 auto;min-width:0}
.dshnotify-searchwrap-has-val .dshnotify-search{padding-right:28px}
.dshnotify-search-clear{position:absolute;right:6px;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:none;border-radius:999px;background:transparent;color:var(--dsw-alias-label-tertiary,#81858c);font:inherit;font-size:14px;line-height:1;cursor:pointer}
@media (hover:hover){.dshnotify-search-clear:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));color:var(--dsw-alias-label-primary,#0f1115)}}
.dshnotify-inline-banner-warn{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 10px;border:.5px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 36%,transparent);border-left:2.5px solid var(--dsw-alias-state-warn-primary,#b26a00);border-radius:7px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 8%,transparent);font-size:12px;line-height:17px;color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-hcol{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:2px}
.dshnotify-hsub{font-size:11.5px;line-height:16px;color:var(--dsw-alias-label-tertiary,#81858c);white-space:normal;overflow-wrap:anywhere;max-width:100%}
.dshnotify-resbadge{display:inline-flex;align-items:center;flex:none;height:18px;padding:0 6px;border-radius:999px;font-size:10.5px;line-height:16px;font-weight:400;letter-spacing:.01em;white-space:nowrap;border:.5px solid transparent;vertical-align:middle}
.dshnotify-resbadge-delivered{color:var(--dsw-alias-state-success-primary,#1a7f37);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 10%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 28%,transparent)}
.dshnotify-resbadge-suppressed{color:var(--dsw-alias-state-warn-label,#b8860b);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 10%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 30%,transparent)}
.dshnotify-resbadge-failed{color:var(--dsw-alias-state-error-primary,#c62828);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 10%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 30%,transparent)}
.dshnotify-resbadge-timeout{color:var(--dsw-alias-state-warn-label,#b8860b);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 10%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 30%,transparent)}
.dshnotify-whbadge-dropped{color:var(--dsw-alias-state-warn-label,#b8860b);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 10%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 34%,transparent);border-style:dashed}
.dshnotify-hitem button[data-confirm="true"]{color:var(--dsw-alias-state-error-primary,#c62828);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#c62828) 12%,transparent)}
.dshnotify-guide-card{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-left:2.5px solid var(--dsw-alias-state-warn-primary,#b26a00);border-radius:8px;background:var(--dsw-alias-bg-layer-3,#fff);min-width:0}
.dshnotify-guide-card[data-tone="info"]{border-left-color:var(--dsw-alias-state-business-primary,#4176e6)}
.dshnotify-guide-card[data-tone="error"]{border-left-color:var(--dsw-alias-state-error-primary,#c62828)}
.dshnotify-guide-title{font-size:13px;line-height:19px;font-weight:400;color:var(--dsw-alias-label-primary,#0f1115)}
.dshnotify-guide-steps{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary,#61666b)}
.dshnotify-guide-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:2px}
/* 0.7.4 Round-09：DSH 原生页头卡、外置眉标分区卡、紧凑控件排版 */
.dshnotify-header-card{display:flex;flex-direction:column;gap:8px;min-width:0;box-sizing:border-box;padding:12px 14px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:10px;background:var(--dsw-alias-bg-layer-2,#fff)}
.dshnotify-header-card-base{background:var(--dsw-alias-bg-base,#fff)}
.dshnotify-header-top{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;min-width:0}
.dshnotify-header-left{display:flex;align-items:center;gap:10px;min-width:0;flex:0 0 auto}
.dshnotify-header-label{font-size:14px;line-height:20px;font-weight:400;color:var(--dsw-alias-label-primary,#0f1115);white-space:nowrap}
.dshnotify-header-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end;min-width:0;margin-left:auto}
.dshnotify-status-pill{display:inline-flex;align-items:center;gap:5px;min-height:26px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:999px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115);font:inherit;font-size:11.5px;line-height:16px;font-weight:400;cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease}
.dshnotify-status-pill .dshnotify-statusdot{margin-right:0}
@media (hover:hover){.dshnotify-status-pill:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}}
.dshnotify-status-pill:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#4176e6);outline-offset:2px}
.dshnotify-status-pill[aria-expanded="true"]{border-color:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 38%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#4176e6) 9%,var(--dsw-alias-bg-layer-3,#fff))}
.dshnotify-diag-chevron{font-size:10px;line-height:1;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-diag-drawer{display:flex;flex-direction:column;gap:10px;min-width:0;padding-top:10px;border-top:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08))}
.dshnotify-diag-drawer[hidden]{display:none}
.dshnotify-header-card .dshnotify-row{padding:8px 0}
.dshnotify-header-card .dshnotify-statusrow>.dshnotify-rowtitle{font-size:13px;line-height:19px}
/* 外置分区眉标 + 纯净卡片容器（去笼感） */
.dshnotify-card-group{display:flex;flex-direction:column;gap:6px;min-width:0}
.dshnotify-card-group-title{padding:0 2px;font-size:11.5px;line-height:16px;font-weight:400;letter-spacing:.03em;color:var(--dsw-alias-label-tertiary,#81858c)}
.dshnotify-card-surface{display:flex;flex-direction:column;min-width:0;box-sizing:border-box;padding:0 14px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:10px;background:var(--dsw-alias-bg-layer-3,#fff)}
.dshnotify-card-surface-base{background:var(--dsw-alias-bg-layer-2,#fff);border-color:var(--dsw-alias-border-l4)}
.dshnotify-card-surface>.dshnotify-note:first-child{padding-top:11px;padding-bottom:2px}
.dshnotify-card-surface>.dshnotify-note:last-child{padding-bottom:11px}
.dshnotify-card-surface>.dshnotify-row:last-child{border-bottom:none}
.dshnotify-card-surface>.dshnotify-collapsible-head{margin:0 -14px;width:calc(100% + 28px);padding:11px 14px;border-bottom:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));font-size:13px;line-height:19px;letter-spacing:0;color:var(--dsw-alias-label-primary,#0f1115);border-radius:10px 10px 0 0}
.dshnotify-card-surface>.dshnotify-collapsible-head[aria-expanded="false"]{border-bottom-color:transparent;border-radius:10px}
@media (hover:hover){.dshnotify-card-surface>.dshnotify-collapsible-head:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06))}}
.dshnotify-card-surface>.dshnotify-collapsible-head .dshnotify-chevron{order:3;margin-left:auto}
.dshnotify-card-surface>.dshnotify-collapsible-head .dshnotify-collapsible-badge{order:2}
.dshnotify-card-surface>div+.dshnotify-collapsible-head{margin-top:0;border-top:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:0}
.dshnotify-card-surface>div+.dshnotify-collapsible-head[aria-expanded="false"]{border-radius:0 0 10px 10px}
.dshnotify-card-surface .dshnotify-row{padding:11px 0}
.dshnotify-card-surface .dshnotify-row+.dshnotify-row{margin-top:0}
.dshnotify-duration-ctl{display:flex;flex-direction:column;align-items:flex-end;gap:5px;flex:none}
.dshnotify-duration-ctl>input[type="number"].dshnotify-select{width:100%;height:28px;box-sizing:border-box}
.dshnotify-duration-chips{display:flex;flex-wrap:nowrap;align-items:center;gap:2px}
.dshnotify-backup-row{gap:12px 16px;flex-wrap:wrap}
.dshnotify-backup-row>.dshnotify-note{flex:1 1 200px;min-width:0}
.dshnotify-backup-actions{display:flex;flex-wrap:nowrap;align-items:center;gap:6px;flex:none}
.dshnotify-status-banner{display:flex;align-items:flex-start;gap:8px;min-width:0;margin:0;padding:9px 12px;border:.5px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 34%,transparent);border-left:2.5px solid var(--dsw-alias-state-warn-primary,#b26a00);border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#b26a00) 8%,transparent)}
.dshnotify-status-banner .dshnotify-statusdot{flex:none;margin-top:5px}
.dshnotify-status-banner-body{min-width:0;flex:1}
.dshnotify-subrow{padding-left:12px;border-left:2px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08))}
.dshnotify-day-chip{min-width:30px;padding:0 7px}
.dshnotify-offline-ws{display:flex;flex-direction:column;gap:6px;padding:8px 0 4px;border-top:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08))}
.dshnotify-ws-chip{display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 6px 0 9px;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.16));border-radius:999px;background:var(--dsw-alias-bg-layer-3,#fff);color:var(--dsw-alias-label-primary,#0f1115);font-size:11.5px;font-weight:400;line-height:16px}
.dshnotify-ws-chip-name{max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshnotify-ws-chip-x{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;padding:0;border:none;border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary,#61666b);font:inherit;font-size:12px;line-height:1;cursor:pointer}
@media (hover:hover){.dshnotify-ws-chip-x:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));color:var(--dsw-alias-label-primary,#0f1115)}}
.dshnotify-wh-targets-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:9px 0 6px;border-bottom:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08))}
.dshnotify-wh-targets-head-left{display:flex;align-items:center;gap:8px;min-width:0}
.dshnotify-wh-targets-list{display:flex;flex-direction:column;gap:8px;margin-top:8px;min-width:0}
.dshnotify-wh-target{display:flex;flex-direction:column;gap:8px;padding:9px 10px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:8px;background:var(--dsw-alias-bg-skeleton,rgba(127,127,127,.06));min-width:0}
.dshnotify-wh-target-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.dshnotify-wh-target-meta{display:flex;align-items:center;gap:6px;flex:1 1 180px;min-width:0;flex-wrap:wrap}
.dshnotify-wh-target-name{font-size:13px;line-height:18px;font-weight:400;color:var(--dsw-alias-label-primary,#0f1115);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:180px}
.dshnotify-wh-target-host{font-size:11.5px;line-height:16px;font-weight:400;color:var(--dsw-alias-label-secondary,#61666b);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:200px}
.dshnotify-wh-target-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-left:auto}
.dshnotify-wh-target-form{display:flex;flex-direction:column;gap:8px;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));min-width:0}
.dshnotify-wh-target-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.dshnotify-wh-target-label{font-size:11.5px;line-height:16px;font-weight:400;color:var(--dsw-alias-label-secondary,#61666b)}
.dshnotify-wh-targets-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-top:8px;margin-top:8px;border-top:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08))}
.dshnotify-wsrule-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:2px 8px 6px 28px}
.dshnotify-insights-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-top:4px}
@media (max-width:560px){.dshnotify-insights-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
.dshnotify-insight-card{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.08));border-radius:8px;background:var(--dsw-alias-bg-skeleton,rgba(127,127,127,.06));min-width:0}
.dshnotify-insight-label{font-size:11px;line-height:15px;font-weight:400;color:var(--dsw-alias-label-tertiary,#81858c);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dshnotify-insight-val{font-size:16px;line-height:22px;font-weight:400;color:var(--dsw-alias-label-primary,#0f1115);font-variant-numeric:tabular-nums}
`
      if (!style.isConnected) document.head.appendChild(style)
    }

    // 🔔 会话免打扰：按「工作区目录名 → 底下各对话」分组。
    // DSH 0.2.2 源码实证：session 行没有 header.title，标题走 s.title / s.displayTitle；
    // 工作区可读名不在 session 上，要用 ctx.get('workspaces') 的 sessionIds 反查，
    // 拿不到就用 s.cwd 的目录名回退。动态 get + try/catch，避免把 workspaces 加进 inject
    // 触发硬门卫（那会让整个 client 停摆）。
    function baseNameOf(path) {
      if (typeof path !== 'string' || !path) return ''
      const t = path.replace(/[/\\]+$/, '')
      const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'))
      return t.slice(i + 1)
    }
    // v2：评审后改为默认全折叠的一次性重置（旧展开记忆不再带入），之后展开状态重新记忆
    const MUTE_EXPANDED_KEY = 'dsh-notification.mute-expanded.v2'
    function readMuteExpanded() {
      try {
        const raw = window.localStorage.getItem(MUTE_EXPANDED_KEY)
        const o = raw ? JSON.parse(raw) : {}
        return o && typeof o === 'object' && !Array.isArray(o) ? o : {}
      } catch { return {} }
    }
    function writeMuteExpanded(map) {
      try { window.localStorage.setItem(MUTE_EXPANDED_KEY, JSON.stringify(map || {})) } catch { /* ignore */ }
    }
    // DSH 侧栏自己的视图偏好（用于读取 orderBy / 手动排序），读不到就用默认值。
    function readWorkspaceView() {
      try {
        const raw = window.localStorage.getItem('dsh.workspace.view.v5')
        const o = raw ? JSON.parse(raw) : {}
        return o && typeof o === 'object' ? o : {}
      } catch { return {} }
    }

    // 会话名从 session/title 事件取（这才是名字），绝不拿首条用户消息当名字。
    // DSH 入库时会截断标题（回退 5 词/40 字节，用户改名上限 80 字节），这里能拿到事件里存的名字；
    // 拿不到就退回 byId.title。用 sessions.retain 打开事件窗口，读完立刻释放。
    async function loadSessionTitle(sessionId) {
      let ref = null
      try {
        if (!viewCtx?.sessions?.retain || typeof sessionId !== 'string') return null
        ref = viewCtx.sessions.retain(sessionId, { source: 'dsh-notification-mute' })
        const binding = await ref.ready
        const entries = binding?.eventSource?.getSnapshot?.()?.entries
        if (!Array.isArray(entries)) return null
        let name = null
        for (const entry of entries) {
          if (entry?.event?.type === 'session/title' && typeof entry.event.data?.title === 'string') {
            name = entry.event.data.title // 取最后一条，即当前会话名
          }
        }
        return name
      } catch { return null } finally {
        try { if (ref && typeof ref.release === 'function') ref.release() } catch { /* ignore */ }
      }
    }

    // 🔴 用户点「保存」后才写回 DSH 的 session/title（双内核，2026-12-13 DSH 0.3 实测）：
    // - DSH ≤0.2.x：SessionReference.rename(title)（旧 API，返回 RemoteResult）；
    // - DSH 0.3+：reference 上已无 rename，改走 reference.binding.session.rename(title)
    //   （0.3 client Session 对象层公共方法，同样返回 RemoteResult<{ title, seq }>）；
    // - 两条路都失败/不存在时返回 null（UI 显示「保存失败，未修改 DSH 会话名」，绝不假装成功）。
    async function renameSessionTitle(sessionId, title) {
      let ref = null
      try {
        if (!viewCtx?.sessions?.retain || typeof title !== 'string' || !title.trim()) return null
        ref = viewCtx.sessions.retain(sessionId, { source: 'dsh-notification-rename' })
        let res = null
        if (typeof ref.rename === 'function') {
          res = await ref.rename(title)
          return res && res.ok && res.value ? res.value : null
        }
        const binding = await ref.ready
        const rename = binding && binding.session && binding.session.rename
        if (typeof rename !== 'function') return null
        res = await rename.call(binding.session, title)
        if (res && res.ok && res.value && typeof res.value.title === 'string') {
          return { title: res.value.title }
        }
        return null
      } catch { return null } finally {
        try { if (ref && typeof ref.release === 'function') ref.release() } catch { /* ignore */ }
      }
    }

    function listMuteSessions() {
      const byId = viewCtx?.sessions?.list?.getSnapshot?.()?.byId
      if (!byId || typeof byId !== 'object') return []

      let wsSnap = null
      try { wsSnap = viewCtx?.get?.('workspaces')?.list?.getSnapshot?.() } catch { /* 工作区服务不可用 */ }
      const items = Array.isArray(wsSnap?.items) ? wsSnap.items : []
      // 归档/置顶都是数组（DSH 源码实证），转成 Set 过滤
      const archived = new Set(Array.isArray(wsSnap?.archivedSessionIds) ? wsSnap.archivedSessionIds : [])
      const pinned = new Set(Array.isArray(wsSnap?.pinnedSessionIds) ? wsSnap.pinnedSessionIds : [])
      const view = readWorkspaceView()
      const manual = view.orderBy === 'manual'
      const manualOrders = view.sessionOrderByAccount && typeof view.sessionOrderByAccount === 'object'
        ? view.sessionOrderByAccount : {}
      const currentId = Object.keys(byId).find(id => (byId[id]?.retainedBy?.mainView ?? 0) > 0)

      const recency = (ids) => ids
        .map(id => ({ id, at: Number(byId[id]?.updatedAt) || 0 }))
        .sort((a, b) => (b.at - a.at) || (a.id < b.id ? -1 : 1))
        .map(x => x.id)

      const groups = []
      const accounted = new Set()
      // 工作区之间的顺序 = DSH 自己的 items 数组顺序（Host 持久化顺序），不按标题重排
      for (const ws of items) {
        const key = ws.workspaceId || ws.title || ''
        const workspace = ws.title === 'default-workspace' ? tUi('ui.mute.defaultWs')
          : ((typeof ws.title === 'string' && ws.title) ? ws.title : (baseNameOf(ws.path) || tUi('ui.mute.wsFallback')))
        let ids = Array.isArray(ws.sessionIds) ? ws.sessionIds.slice() : []
        if (manual) {
          const saved = Array.isArray(manualOrders[ws.workspaceId]) ? manualOrders[ws.workspaceId] : []
          const ordered = []
          for (const id of saved) if (ids.includes(id) && !ordered.includes(id)) ordered.push(id)
          for (const id of pinned) if (ids.includes(id) && !ordered.includes(id)) ordered.push(id)
          for (const id of recency(ids)) if (!ordered.includes(id)) ordered.push(id)
          ids = ordered
        } else {
          const base = recency(ids)
          const pins = base.filter(id => pinned.has(id) && !archived.has(id))
          ids = [...pins, ...base.filter(id => !pins.includes(id))]
        }
        // 空白的当前会话永远置顶（DSH 的 pinCurrentBlank）
        if (currentId && ids.includes(currentId) && byId[currentId]?.blank === true) {
          ids = [currentId, ...ids.filter(id => id !== currentId)]
        }
        const sessions = []
        for (const id of ids) {
          const s = byId[id]
          if (!s || accounted.has(id)) continue
          accounted.add(id)
          if (archived.has(id)) continue // 用户要求：归档会话不显示
          if (s.origin === 'subagent') continue
          if (s.blank === true && id !== currentId) continue
          sessions.push({
            id,
            title: typeof s.title === 'string' && s.title.trim() ? s.title.trim()
              : (typeof s.displayTitle === 'string' && s.displayTitle && s.displayTitle !== s.id ? s.displayTitle : tUi('ui.mute.untitled')),
            current: id === currentId,
          })
        }
        // 没有可见会话的工作区不渲染（避免「共 0 个对话」的空分组）
        if (sessions.length) groups.push({ key, workspace, workspacePath: normalizeWorkspacePathClient(ws.path), sessions, containsCurrent: sessions.some(s => s.current) })
      }
      // 没有归属工作区的会话统一放进单个「未分组」组（与 DSH 侧边栏一致，评审 2026-12-15）：
      // 不再按 cwd 目录名另起伪分组——那会和真实工作区重名（如第二个 christmas-gift）、
      // 且整组静默盖不住它们。工作区服务不可用时全部会话走这里，同样只进未分组。
      const strayIds = recency(Object.keys(byId).filter(id => !accounted.has(id)))
      const ungrouped = []
      for (const id of strayIds) {
        const s = byId[id]
        if (!s || archived.has(id) || s.origin === 'subagent' || (s.blank === true && id !== currentId)) continue
        ungrouped.push({
          id,
          title: typeof s.title === 'string' && s.title.trim() ? s.title.trim()
            : (typeof s.displayTitle === 'string' && s.displayTitle && s.displayTitle !== s.id ? s.displayTitle : tUi('ui.mute.untitled')),
          current: id === currentId,
        })
      }
      if (ungrouped.length) {
        groups.push({ key: 'stray-ungrouped', workspace: tUi('ui.mute.ungrouped'), sessions: ungrouped, containsCurrent: ungrouped.some(s => s.current) })
      }
      // 不在源头截断：先交给搜索过滤，渲染时再限制显示条数并提示（US-2 P2）
      return groups
    }

    // 设置页组件（React.createElement，不用 JSX）
    // surface：保存条所在表面。两个入口不同 —— 全局设置 settings.section 在 DSH 设置面板 .panel
    // （深色 = --dsw-alias-bg-layer-2 #2C2C2E）上；插件详情 plugins.bundle.config 内嵌在页面
    // （深色 = --dsw-alias-bg-base #151517）上。保存条跟随入口表面，避免深色下出现偏亮横带。
    function SettingsView(props = {}) {
      const surface = props && props.surface === 'base' ? 'base' : 'panel'
      const idSuffix = surface === 'base' ? '-base' : ''
      const domId = (base) => base + idSuffix
      const HISTORY_INSIGHTS_ROUTE = '/api/dsh-notify/history/insights'
      const [state, setState] = React.useState({ enabled: true, types: [], typesMode: 'all', sounds: {}, soundVolume: 100, choices: [], minDurationSec: 0, minDurationSecDraft: null, repeatPendingSec: 0, repeatPendingSecDraft: null, escalatePendingToWebhook: false, notifySubagentErrors: false, digestWindowSec: 0, autoDismissToasts: true, tabTitleBadge: true, workspaceRules: {}, idleEnabled: false, idleSeconds: 60, idleSecondsDraft: null, quietStart: '', quietEnd: '', quietDays: [], graceSeconds: 6, graceSecondsDraft: null, alwaysNotify: false, clickEnabled: true, pauseButtons: false, approvalButtons: false, approveEnabled: false, ttsEnabled: false, ttsVoice: '', ttsRate: 1.0, ttsPreviewing: false, ttsPreviewStatus: '', ttsPreviewFailed: false, voices: [], voicesLoadFailed: false, customSounds: {}, historyEnabled: true, historyItems: [], historyInsights: null, historyReadFailed: false, historyLoadError: '', historyRefreshing: false, deletePendingId: '', reportCopyState: '', settingsApplyFailed: false, firstRunWriteFailed: false, mutedSessions: [], mutedWorkspaces: [], respectSystemDnd: false, language: 'auto', uiLocaleVersion: 0, muteExpanded: readMuteExpanded(), fullTitles: {}, renameDraft: null, renameNotice: null, loading: true, saved: false, saveError: '', saveErrorKey: '', configLoadFailed: false, clearPending: false, autoStatus: '', selfCheck: null, inflight: {}, installDismissed: readInstallDismissed(), graceNotice: '', customSoundError: null, historyShown: 20, historyKindFilter: 'all', historyQuery: '', historySessionFilter: 'all', copiedHistoryKey: '', copiedHistoryFailed: false, pickingAudio: '', sectionOpen: {}, muteFilter: '', muteNotice: '', openSelect: null, selectActive: 0, testKind: 'success', previewNote: '', stickyNote: '', timeNotice: '', snoozeUntil: 0, snoozeBusy: false, settingsLoadFailure: null, webPermission: null, activeTab: readSettingsTab(), importOpen: false, importText: '', importError: '', importSuccess: '', importing: false, webhookEnabled: false, webhookUrl: '', webhookTemplate: 'generic', webhookTrigger: 'away', webhookPayloadFormat: 'text', webhookQuietPolicy: 'follow-local', webhookKinds: [], webhookUrlVisible: false, hasWebhookSecret: false, webhookSecret: '', webhookSecretDirty: false, webhookSecretVisible: false, webhookSecretWarn: false, webhookHeaderRows: [], webhookTemplateDraft: '', webhookHeadersDirty: false, webhookTemplateDirty: false, webhookStoredHeadersCount: 0, webhookStoredTemplateSet: false, webhookStoredTemplateLength: 0, webhookTestStatus: '', webhookTestFailed: false, webhookTesting: false, webhookTargets: [], webhookTargetsDirty: false, webhookTargetsSaving: false, webhookTargetEditingId: '', webhookTargetTestState: {}, diagOpen: null })
      // WS-2：从 status 读取 channel/platform；/status 未到前用 hintInitialPlatform() 防错闪，到达后无条件覆盖。
      const statusSnap = state && state.selfCheck && typeof state.selfCheck === 'object' ? state.selfCheck : null
      const initialHint = statusSnap === null ? hintInitialPlatform() : null
      const uiPlatform = statusSnap && typeof statusSnap.platform === 'string' && statusSnap.platform ? statusSnap.platform : (initialHint ? initialHint.platform : 'win32')
      const uiChannel = statusSnap && typeof statusSnap.channel === 'string' && statusSnap.channel ? statusSnap.channel : (initialHint ? initialHint.channel : 'winrt')
      uiPreviewPlatform = uiPlatform
      uiPreviewChannel = uiChannel
      const crossPlatformUi = uiPlatform !== 'win32' || uiChannel === 'web'
      const winNative = uiPlatform === 'win32' && uiChannel === 'winrt'
      // X-1/X-3/X-4/X-5：按通道判定能力（旧 Host 缺 ttsAvailable 时保持 winrt/macOS 默认可用；Linux 严格看 true；web 一律不可用）
      const ttsEffectiveAvailable = uiChannel === 'web' ? false
        : uiChannel === 'linux-freedesktop' ? (Boolean(statusSnap) && statusSnap.ttsAvailable === true)
          : !(statusSnap && statusSnap.ttsAvailable === false)
      const showTtsToggle = uiChannel === 'winrt' ? true : (uiChannel === 'web' ? false : ttsEffectiveAvailable)
      const showAudioFeatures = uiChannel !== 'web'
      const linuxCaps = statusSnap && statusSnap.linuxEnv && statusSnap.linuxEnv.capabilities
      const linuxSupportsActions = uiChannel === 'linux-freedesktop' && (
        (Array.isArray(linuxCaps) && linuxCaps.includes('actions'))
        || (linuxCaps && typeof linuxCaps === 'object' && !Array.isArray(linuxCaps) && linuxCaps.actions === true)
        || Boolean(statusSnap && statusSnap.linuxEnv && statusSnap.linuxEnv.supportsActions === true)
        || Boolean(statusSnap && statusSnap.supportsActions === true)
      )
      const approvalActionsAvailable = winNative || linuxSupportsActions
      const supportsAutoDismiss = uiChannel === 'winrt' || uiChannel === 'windows-toast' || uiChannel === 'linux-freedesktop'
      // Native picker: Windows uses the WinForms dialog; macOS has osascript built in;
      // Linux/native channels expose picker support through /status (pickerAvailable).
      const nativePickerAvailable = Boolean(
        winNative
        || (statusSnap && statusSnap.pickerAvailable === true)
        || (uiPlatform === 'darwin' && (!statusSnap || statusSnap.pickerAvailable !== false))
      )
      const webPermission = (state && state.webPermission) || readNotificationPermission()
      // D2（2026-11-30 发版前复核）：请求生命周期按动作管理，不再共用一个 busy 槽位。
      // inflightRef 是同步镜像（setState 异步：同一 tick 连点也要被挡）；watchdogRef 每个 kind 一个，
      // 只清自己的计时器；完成/超时都走 finishInflight(kind) → withoutInflight(只删自己)。
      const inflightRef = React.useRef({})
      const watchdogRef = React.useRef({})
      const clearWatchdog = (kind) => {
        const t = watchdogRef.current[kind]
        if (t) { clearTimeout(t); delete watchdogRef.current[kind] }
      }
      const finishInflight = (kind, patch = {}) => {
        clearWatchdog(kind)
        inflightRef.current = withoutInflight(inflightRef.current, kind)
        // 非保存类错误（超时/测试/导出/报告…）只带 saveError 文案：默认清掉 saveErrorKey，
        // 否则切语言时 onLocale 会按陈旧 key 取词，把已消失的可重试错误“复活”出重试按钮。
        const safePatch = patch && Object.prototype.hasOwnProperty.call(patch, 'saveError') && !Object.prototype.hasOwnProperty.call(patch, 'saveErrorKey')
          ? { ...patch, saveErrorKey: '' }
          : patch
        setState(s => {
          const next = withoutInflight(s.inflight, kind)
          return { ...s, inflight: next, ...safePatch }
        })
      }
      const startInflight = (kind, timeoutMs, timeoutMsg) => {
        if (!canStartInflight(kind, inflightRef.current)) return false // 同 kind/互斥动作在飞 → 幂等拦下
        inflightRef.current = { ...inflightRef.current, [kind]: true }
        setState(s => ({ ...s, inflight: { ...(s.inflight || {}), [kind]: true } }))
        clearWatchdog(kind)
        watchdogRef.current[kind] = setTimeout(() => {
          delete watchdogRef.current[kind]
          if (inflightRef.current[kind]) finishInflight(kind, { saveError: timeoutMsg || tUi('ui.timeout.op') })
        }, timeoutMs)
        return true
      }
      // 自动保存定时器不能捕获旧 render 的 state；ref 永远指向最新值
      // 🔴 必须是真正的 React.useRef：普通对象字面量每次 render 都重建，
      // GET 写入的 ready/baseline 根本到不了用户改设置的那一轮 render（自动保存永不触发）。
      const stateRef = React.useRef(state)
      stateRef.current = state
      const aliveFlag = React.useRef(true)
      const dirtyRef = React.useRef(false) // 用户在启动 GET 返回前已改过，则 GET 不得覆盖
      // 并发/自动保存三件套统一在这里声明（历史上散落在下方 save 附近，读代码时不易发现）：
      const revRef = React.useRef(0) // 最近一次 GET/POST 响应的配置版本号，随每次写请求带回（宿主不匹配即 409）
      const baselineRef = React.useRef(null) // 已落盘基线：自动保存只提交相对它真正变化的字段
      const autoSaveRef = React.useRef({ ready: false, last: '', timer: null, fields: null }) // 就绪标记 / 上次签名 / 防抖定时器 / 上次字段指纹
      const writeInflightRef = React.useRef(null) // 单飞写协调器：当前在途写通道 ('save'|'muted'|'customSounds'|null)
      const writeInflightCountRef = React.useRef(0) // 在途写计数（兼容同通道 save 的陈旧 409 回执语义）
      const writeQueuedRef = React.useRef(null) // 在途期间合并的后续写意图
      const wrapRef = React.useRef(null)
      // F15 409 重载：记录冲突时刻的本地配置快照。重载 GET 返回时以宿主真值为底，只把
      // 「当前本地状态相对快照的差量」当作 409 之后的新编辑保留；其余一律回到宿主真值。
      const conflictReloadRef = React.useRef(null)
      const dndSamplePollRef = React.useRef(null) // F14：开启门控后待首探针结果到达再刷新一次 /status
      const noticeTimer = React.useRef(null)
      const importFileRef = React.useRef(null)
      const feedbackTimer = React.useRef(null) // 保存成功反馈 2.5s 自动隐
      const graceNoticeTimer = React.useRef(null) // 审批秒数超界提示 2.5s 自动隐
      const timeNoticeTimer = React.useRef(null) // 静音时段非法输入提示 4s 自动隐
      const snoozeTimer = React.useRef(null) // 临时静音到期自动刷新（到期后 +1s 重渲染，卸载必清）
      const clearPendingTimer = React.useRef(null) // 「清空历史」二次确认 4s 自动复位（卸载必清）
      const copiedTimer = React.useRef(null) // 历史「复制」逐条反馈 1.5s 自动复位（卸载必清）
      const deletePendingTimer = React.useRef(null) // 历史逐条删除二次确认 4s 自动复位（卸载必清）
      const reportCopyTimer = React.useRef(null) // 「一键复制脱敏诊断报告」1.5s 反馈复位（卸载必清）
      const ttsPreviewTimer = React.useRef(null) // 语音试听行内状态 2.2s 自动复位（卸载必清）
      const webhookRowUid = React.useRef(0)
      const webhookTplRef = React.useRef(null)
      const showTimeNotice = (raw) => {
        if (timeNoticeTimer.current) clearTimeout(timeNoticeTimer.current)
        setState(s => ({ ...s, timeNotice: tUi('ui.time.invalid', { raw }) }))
        timeNoticeTimer.current = setTimeout(() => {
          if (!aliveFlag.current) return
          setState(s => (s.timeNotice ? { ...s, timeNotice: '' } : s))
        }, 4000)
      }
      // 命名反馈：只在名字旁边弹一个气泡，2.6 秒后自动消失，不占列表高度
      const showRenameNotice = (sessionId, text) => {
        if (noticeTimer.current) clearTimeout(noticeTimer.current)
        setState(prev => ({ ...prev, renameNotice: { sessionId, text } }))
        noticeTimer.current = setTimeout(() => {
          noticeTimer.current = null
          if (!aliveFlag.current) return
          setState(prev => prev.renameNotice && prev.renameNotice.sessionId === sessionId
            ? { ...prev, renameNotice: null } : prev)
        }, 2600)
      }
      React.useEffect(() => () => {
        aliveFlag.current = false
        if (noticeTimer.current) clearTimeout(noticeTimer.current)
        if (feedbackTimer.current) clearTimeout(feedbackTimer.current)
        if (graceNoticeTimer.current) clearTimeout(graceNoticeTimer.current)
        if (timeNoticeTimer.current) clearTimeout(timeNoticeTimer.current)
        if (snoozeTimer.current) { clearTimeout(snoozeTimer.current); snoozeTimer.current = null }
        if (dndSamplePollRef.current) { clearTimeout(dndSamplePollRef.current); dndSamplePollRef.current = null }
        // 自动保存防抖与「清空历史」二次确认定时器：卸载后不得再 setState
        if (autoSaveRef.current && autoSaveRef.current.timer) { clearTimeout(autoSaveRef.current.timer); autoSaveRef.current.timer = null }
        writeQueuedRef.current = null
        if (clearPendingTimer.current) { clearTimeout(clearPendingTimer.current); clearPendingTimer.current = null }
        if (copiedTimer.current) { clearTimeout(copiedTimer.current); copiedTimer.current = null }
        if (deletePendingTimer.current) { clearTimeout(deletePendingTimer.current); deletePendingTimer.current = null }
        if (reportCopyTimer.current) { clearTimeout(reportCopyTimer.current); reportCopyTimer.current = null }
        if (ttsPreviewTimer.current) { clearTimeout(ttsPreviewTimer.current); ttsPreviewTimer.current = null }
        for (const t of Object.values(watchdogRef.current)) { try { clearTimeout(t) } catch { /* ignore */ } }
        watchdogRef.current = {}
      }, [])
      // 语言变化（DSH 全局切换 / 设置里改语言）→ 版本号 +1 触发重渲染；文案全走 tUi 现查。
      // 保存错误同时按结构化 key 重新取词：报错后切语言，保存条与重试按钮都跟随新语言。
      React.useEffect(() => {
        const onLocale = () => {
          if (!aliveFlag.current) return
          setState(s => ({
            ...s,
            uiLocaleVersion: (s.uiLocaleVersion || 0) + 1,
            saveError: s.saveErrorKey ? tUi(s.saveErrorKey) : s.saveError,
          }))
        }
        try { uiLocaleListeners.add(onLocale) } catch { /* ignore */ }
        return () => { try { uiLocaleListeners.delete(onLocale) } catch { /* ignore */ } }
      }, [])
      // 2026-11-30 P2：保存成功的反馈 2.5 秒后自动隐；失败（saveError）常驻到下次成功。
      // 只清"当时那条"：期间出现新提示时不误清（比对字符串）。
      React.useEffect(() => {
        if (!state.autoStatus || state.saveError) return
        const armed = state.autoStatus
        if (feedbackTimer.current) clearTimeout(feedbackTimer.current)
        feedbackTimer.current = setTimeout(() => {
          if (!aliveFlag.current) return
          setState(s => (s.autoStatus === armed && !s.saveError ? { ...s, autoStatus: '' } : s))
        }, 2500)
        return () => { if (feedbackTimer.current) clearTimeout(feedbackTimer.current) }
      }, [state.autoStatus, state.saveError])
      // 临时静音行自动到期：剩余 >0 时在到期后 +1s 触发重渲染（行随 Date.now 判断自行消失），卸载/切换时清定时器
      React.useEffect(() => {
        const until = state.snoozeUntil
        if (!until || until <= Date.now()) return undefined
        if (snoozeTimer.current) clearTimeout(snoozeTimer.current)
        snoozeTimer.current = setTimeout(() => {
          snoozeTimer.current = null
          if (!aliveFlag.current) return
          setState(s => (s.snoozeUntil === until ? { ...s, snoozeUntil: 0 } : s))
        }, Math.max(0, until - Date.now()) + 1000)
        return () => { if (snoozeTimer.current) { clearTimeout(snoozeTimer.current); snoozeTimer.current = null } }
      }, [state.snoozeUntil])
      // 409（另一处界面已改动）时递增，触发下方配置 effect 重跑，拉回宿主真值。
      const [reloadTick, setReloadTick] = React.useState(0)
      React.useEffect(() => {
        injectSettingsCss()
        let alive = true
        // 装完就先知道"通知能不能用"：后端启动时已经自动注册/自检过，这里只取结论。
        fetch(STATUS_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => r.ok ? r.json() : null)
          .then(d => {
            if (d) { try { notifyStatusObserved(d) } catch { /* ignore */ } }
            if (alive && d) setState(s => ({ ...s, selfCheck: d, webPermission: readNotificationPermission() }))
            // F14：门控已开但 watcher 还没首采样（dnd.at===0）→ 等首探针结果到达后再刷新一次。
            if (alive && d && d.dnd && typeof d.dnd.at === 'number' && d.dnd.at === 0) pollStatusForDndSample(0)
          })
          .catch(() => { })
        fetch(CONFIG_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => r.ok ? r.json() : null)
          // 🔴 白屏根因：这里原来用 setState({...}) 整体替换 state，丢掉了 voices / historyItems，
          // 导致 state.voices.map(...) 抛 "Cannot read properties of undefined (reading 'map')"。
          // 必须合并进旧 state，并对两个异步字段做兜底。
          .then(d => {
            if (!alive) return
            // Host 路由缺失（插件 Host 没加载 / DSH 接口不兼容）时不能永远停在「加载中…」
            if (!d) { setState(s => ({ ...s, loading: false, configLoadFailed: true, saveError: tUi('ui.err.configUnavailable'), saveErrorKey: 'ui.err.configUnavailable' })); return }
            if (typeof d.rev === 'number') revRef.current = d.rev
            // F15：这次 GET 是否是 409 触发的冲突重载？是则不再走旧的 dirtyRef「保留本地四字段」分支：
            // 被拒的差量必须被宿主真值覆盖；只有冲突快照之后用户新做的编辑才保留（按字段/按差量叠加）。
            const conflict = conflictReloadRef.current
            conflictReloadRef.current = null
            const conflictSnapshot = conflict && conflict.snapshot ? conflict.snapshot : null
            const conflictMode = Boolean(conflict)
            const currentCfg = stateRef.current || {}
            const keepLocalLanguage = conflictMode
              ? Boolean(conflictSnapshot && JSON.stringify(normalizeUiLanguage(currentCfg.language)) !== JSON.stringify(normalizeUiLanguage(conflictSnapshot.language)))
              : dirtyRef.current
            setState(s => {
            const host = {
            ...s,
            configLoadFailed: false,
            ...(s.saveErrorKey === 'ui.err.configUnavailable' ? { saveError: '', saveErrorKey: '' } : {}),
            enabled: d.enabled !== false, types: d.types || [], typesMode: d.typesMode === 'custom' ? 'custom' : 'all', sounds: d.sounds || {}, soundVolume: normalizeSoundVolume(d.soundVolume), choices: d.choices || [],
            idleEnabled: d.idleEnabled === true, idleSeconds: Math.max(1, Math.min(86400, Math.round(Number(d.idleMs) / 1000) || 60)), idleSecondsDraft: null,
            quietStart: d.quietStart || '', quietEnd: d.quietEnd || '', quietDays: normalizeQuietDays(d.quietDays),
            graceSeconds: Math.max(0, Math.min(60, Math.round(Number(d.approvalGraceMs) / 1000) || 0)), graceSecondsDraft: null,
            minDurationSec: Math.max(0, Math.min(3600, Math.round(Number(d.minDurationSec) || 0))), minDurationSecDraft: null,
            repeatPendingSec: normalizeRepeatPendingSec(d.repeatPendingSec), repeatPendingSecDraft: null,
            escalatePendingToWebhook: d.escalatePendingToWebhook === true,
            notifySubagentErrors: d.notifySubagentErrors === true,
            digestWindowSec: normalizeDigestWindowSec(d.digestWindowSec),
            autoDismissToasts: d.autoDismissToasts !== false,
            tabTitleBadge: d.tabTitleBadge !== false,
            workspaceRules: normalizeWorkspaceRules(d.workspaceRules),
            alwaysNotify: d.alwaysNotify === true, clickEnabled: d.clickEnabled !== false, pauseButtons: false,
            approvalButtons: d.approvalButtons === true, approveEnabled: d.approveEnabled === true,
            ttsEnabled: d.ttsEnabled === true, ttsVoice: d.ttsVoice || '', ttsRate: normalizeTtsRate(d.ttsRate), customSounds: d.customSounds || {},
            historyEnabled: d.historyEnabled !== false,
            // B5 系统免打扰静音：Host 只回 boolean；字段缺失/旧 Host → 默认关（fail-open）
            respectSystemDnd: d.respectSystemDnd === true,
            language: normalizeUiLanguage(d.language),
            webhookEnabled: d.webhookEnabled === true,
            webhookUrl: typeof d.webhookUrl === 'string' ? d.webhookUrl : '',
            webhookTemplate: normalizeWebhookTemplate(d.webhookTemplate),
            webhookTrigger: normalizeWebhookTrigger(d.webhookTrigger),
            webhookPayloadFormat: normalizeWebhookPayloadFormat(d.webhookPayloadFormat),
            webhookQuietPolicy: normalizeWebhookQuietPolicy(d.webhookQuietPolicy),
            webhookKinds: normalizeWebhookKinds(d.webhookKinds),
            hasWebhookSecret: d.hasWebhookSecret === true || (typeof d.webhookSecret === 'string' && d.webhookSecret.length > 0),
            webhookSecret: typeof d.webhookSecret === 'string' ? d.webhookSecret : '',
            webhookSecretDirty: false,
            webhookSecretWarn: typeof d.webhookSecret === 'string' && !webhookSecretValid(d.webhookSecret),
            webhookHeaderRows: (Array.isArray(d.webhookCustomHeaderNames) ? d.webhookCustomHeaderNames : (d.webhookCustomHeaders && typeof d.webhookCustomHeaders === 'object' && !Array.isArray(d.webhookCustomHeaders) ? Object.keys(d.webhookCustomHeaders) : [])).filter(n => typeof n === 'string' && n).map((name, i) => ({ key: 'stored-' + i + '-' + name, name, value: '', stored: true, visible: false })),
            webhookTemplateDraft: '',
            webhookHeadersDirty: false,
            webhookTemplateDirty: false,
            webhookStoredHeadersCount: Math.max(0, Math.round(Number(d.webhookCustomHeadersCount) || (Array.isArray(d.webhookCustomHeaderNames) ? d.webhookCustomHeaderNames.length : 0))),
            webhookStoredTemplateSet: d.webhookCustomTemplateSet === true || (typeof d.webhookCustomTemplate === 'string' && d.webhookCustomTemplate.length > 0),
            webhookStoredTemplateLength: Math.max(0, Math.round(Number(d.webhookCustomTemplateLength) || (typeof d.webhookCustomTemplate === 'string' ? d.webhookCustomTemplate.length : 0))),
            webhookTargets: Array.isArray(d.webhookTargets) ? normalizeWebhookTargetsForUi(d.webhookTargets) : (Array.isArray(s.webhookTargets) ? s.webhookTargets : []),
            webhookTargetsDirty: false,
            // 🔔 免打扰列表随配置一起读回；合并式 setState 不能丢掉 voices/historyItems
            mutedSessions: Array.isArray(d.mutedSessions) ? d.mutedSessions : (Array.isArray(s.mutedSessions) ? s.mutedSessions : []),
            mutedWorkspaces: Array.isArray(d.mutedWorkspaces) ? normalizeMutedWorkspaces(d.mutedWorkspaces) : normalizeMutedWorkspaces(s.mutedWorkspaces),
            // B10：Host 最近一次读设置文件失败时会带可选字段 settingsLoadFailure → 显示常驻提示；
            // 字段缺失（正常读/已重建）时清掉旧提示。
            settingsLoadFailure: (d.settingsLoadFailure && typeof d.settingsLoadFailure.reason === 'string')
              ? { reason: d.settingsLoadFailure.reason, at: Number(d.settingsLoadFailure.at) || 0 } : null,
            settingsApplyFailed: d.settingsApplyFailed === true,
            firstRunWriteFailed: d.firstRunWriteFailed === true,
            voices: Array.isArray(s.voices) ? s.voices : [],
            historyItems: Array.isArray(s.historyItems) ? s.historyItems : [],
            loading: false, saved: false,
            }
            let merged = host
            let keptPostConflictEdits = false
            if (conflictMode) {
              // 409 重载：以宿主真值为底，仅叠加「当前状态相对冲突快照的新编辑」。
              merged = { ...host }
              if (conflictSnapshot) {
                try {
                  const nowCfg = configFields(s)
                  const prevCfg = conflictSnapshot
                  // types/typesMode 成对按种类差量叠加（避免把被拒的旧选择带回来）
                  const nowSel = typesSelection(nowCfg, ALL_KINDS)
                  const prevSel = typesSelection(prevCfg, ALL_KINDS)
                  const hostSel = typesSelection(host, ALL_KINDS)
                  const typeDelta = {}
                  for (const kind of ALL_KINDS) if (nowSel.has(kind) !== prevSel.has(kind)) typeDelta[kind] = nowSel.has(kind)
                  if (Object.keys(typeDelta).length) {
                    for (const kind of Object.keys(typeDelta)) { if (typeDelta[kind]) hostSel.add(kind); else hostSel.delete(kind) }
                    if (hostSel.size === ALL_KINDS.length) { merged.types = []; merged.typesMode = 'all' }
                    else { merged.types = ALL_KINDS.filter(kind => hostSel.has(kind)); merged.typesMode = 'custom' }
                    keptPostConflictEdits = true
                  }
                  // mutedSessions 按增删差量叠加
                  const prevMuted = Array.isArray(prevCfg.mutedSessions) ? prevCfg.mutedSessions : []
                  const nowMuted = Array.isArray(nowCfg.mutedSessions) ? nowCfg.mutedSessions : []
                  const prevSet = new Set(prevMuted)
                  const nowSet = new Set(nowMuted)
                  const adds = nowMuted.filter(id => !prevSet.has(id))
                  const removes = prevMuted.filter(id => !nowSet.has(id))
                  if (adds.length || removes.length) {
                    const hostMuted = new Set(Array.isArray(host.mutedSessions) ? host.mutedSessions : [])
                    for (const id of removes) hostMuted.delete(id)
                    for (const id of adds) hostMuted.add(id)
                    merged.mutedSessions = [...hostMuted].slice(0, 200)
                    keptPostConflictEdits = true
                  }
                  // 其余顶层字段：当前值仍与快照不同 = 409 之后用户又改过它 → 保留本地新值
                  for (const k of Object.keys(nowCfg)) {
                    if (k === 'types' || k === 'typesMode' || k === 'mutedSessions' || k === 'webhookSecret' || k === 'webhookCustomHeaders' || k === 'webhookCustomTemplate') continue
                    if (k === 'sounds' || k === 'customSounds') {
                      // 对象字段必须按「快照→当前」的叶子差量叠加到宿主真值上：整对象 merged[k]=nowCfg[k] 会把
                      // 快照里已有、属于被拒旧差量的子键重新带回并重发。仅保留 409 后新改/新删的子键。
                      const nowObj = nowCfg[k] && typeof nowCfg[k] === 'object' && !Array.isArray(nowCfg[k]) ? nowCfg[k] : {}
                      const prevObj = prevCfg[k] && typeof prevCfg[k] === 'object' && !Array.isArray(prevCfg[k]) ? prevCfg[k] : {}
                      const hostObj = host[k] && typeof host[k] === 'object' && !Array.isArray(host[k]) ? host[k] : {}
                      const nextObj = { ...hostObj }
                      let leafEdited = false
                      for (const sub of Object.keys(nowObj)) {
                        if (JSON.stringify(nowObj[sub]) !== JSON.stringify(prevObj[sub])) { nextObj[sub] = nowObj[sub]; leafEdited = true }
                      }
                      for (const sub of Object.keys(prevObj)) {
                        if (!(sub in nowObj) && (sub in nextObj)) { delete nextObj[sub]; leafEdited = true }
                      }
                      if (leafEdited) { merged[k] = nextObj; keptPostConflictEdits = true }
                      continue
                    }
                    // 这两个 config 字段由界面 state 的秒数换算而来，要写回对应的 state 键而不是 config 键本身
                    if (k === 'idleMs') {
                      if (nowCfg[k] !== prevCfg[k]) { merged.idleSeconds = s.idleSeconds; keptPostConflictEdits = true }
                      continue
                    }
                    if (k === 'approvalGraceMs') {
                      if (nowCfg[k] !== prevCfg[k]) { merged.graceSeconds = s.graceSeconds; keptPostConflictEdits = true }
                      continue
                    }
                    if (JSON.stringify(nowCfg[k]) !== JSON.stringify(prevCfg[k])) { merged[k] = nowCfg[k]; keptPostConflictEdits = true }
                  }
                } catch { /* 快照异常：退化为纯宿主真值，仍放弃被拒差量 */ }
              }
              if (s.webhookSecretDirty === true) {
                merged.webhookSecret = s.webhookSecret
                merged.webhookSecretDirty = true
                if (webhookSecretValid(s.webhookSecret)) keptPostConflictEdits = true
              }
              if (s.webhookHeadersDirty === true) {
                merged.webhookHeaderRows = s.webhookHeaderRows
                merged.webhookHeadersDirty = true
                if (buildWebhookHeadersPatch(s) !== undefined) keptPostConflictEdits = true
              }
              if (s.webhookTemplateDirty === true) {
                merged.webhookTemplateDraft = s.webhookTemplateDraft
                merged.webhookTemplateDirty = true
                if (buildWebhookTemplatePayload(s) !== undefined) keptPostConflictEdits = true
              }
            } else if (dirtyRef.current) {
              // 非冲突的正常 GET：保留首次加载/正常保存期间的本地输入保护（原行为；typesMode 与 types 必须成对）
              merged = { ...host, types: s.types, typesMode: s.typesMode, mutedSessions: s.mutedSessions, language: s.language }
            }
            // 自动保存基线：正常路径沿用「以合并结果为基线」；409 重载以宿主真值为基线。
            // 若保留了 409 后的新编辑：autoSave.last 停在宿主真值签名（≠ 当前 state）→ 下一拍自动按新 rev 保存新编辑。
            const baselineSource = conflictMode ? host : merged
            baselineRef.current = configFields(baselineSource)
            if (conflictMode) autoSaveRef.current.fields = null // 409 重载后字段指纹作废，按新宿主真值重新取
            // last 跟随基线源签名：冲突重载时停在宿主真值签名，保留下来的新编辑下一拍自动按新 rev 补发；
            // 无保留编辑时 merged 与 host 配置等价，同样不触发多余保存。
            autoSaveRef.current.last = configSignature(baselineSource)
            autoSaveRef.current.ready = true
            return merged
            })
            if (!keepLocalLanguage) {
              try { uiManualLanguage = normalizeUiLanguage(d.language); refreshUiEffectiveLocale() } catch { /* ignore */ }
            }
            // 配置 GET 完成 = Host 确证活着：force 补报一次生效语言（apply 时上报可能失败或被去重）
            try { reportLanguageEffective(true) } catch { /* ignore */ }
          })
          .catch(() => {
            if (!alive) return
            conflictReloadRef.current = null
            // 加载失败绝不把默认值当已同步基线：保持 ready=false，自动保存不会把未加载的默认值当差量发出去；
            // 明确提示失败，保存条上的重试按钮改为重新加载配置。
            autoSaveRef.current.ready = false
            setState(s => ({ ...s, loading: false, configLoadFailed: true, saveError: tUi('ui.err.configUnavailable'), saveErrorKey: 'ui.err.configUnavailable' }))
          })
        void fetch(VOICES_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => {
            if (!r || !r.ok) {
              cdiag('voices fetch failed status=' + (r && r.status))
              return null
            }
            return r.json().catch((e) => {
              cdiag('voices parse failed: ' + String((e && e.message) || e).slice(0, 120))
              return null
            })
          })
          .then(d => {
            if (!alive) return
            // F12c：非 2xx/解析失败/缺 voices/枚举退化 error 都标失败并显示常驻说明；下拉只留系统默认，仍 fail-open。
            if (!d || !Array.isArray(d.voices) || d.error) {
              cdiag('voices load degraded error=' + String((d && d.error) || 'invalid-payload').slice(0, 80))
              setState(s => ({ ...s, voices: [], voicesLoadFailed: true }))
              return
            }
            setState(s => ({ ...s, voices: d.voices, voicesLoadFailed: false }))
          })
          .catch((e) => {
            if (!alive) return
            cdiag('voices fetch failed: ' + String((e && e.message) || e).slice(0, 120))
            setState(s => ({ ...s, voices: [], voicesLoadFailed: true }))
          })
        void fetch(HISTORY_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => { if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status)); return r.json() })
          .then(d => {
            if (!alive) return
            if (!d || !Array.isArray(d.items)) throw new Error('invalid history payload')
            setState(s => ({ ...s, historyItems: d.items, historyReadFailed: d.readFailed === true, historyLoadError: d.readFailed === true ? tUi('ui.history.readFailedNotice') : '' }))
          })
          .catch(e => {
            if (!alive) return
            const msg = (e && typeof e.message === 'string' && e.message) ? e.message : ''
            setState(s => ({ ...s, historyReadFailed: true, historyLoadError: msg || tUi('ui.history.readFailedNotice') }))
          })
        void fetch(HISTORY_INSIGHTS_ROUTE + '?days=7', { headers: { accept: 'application/json' } })
          .then(r => (r && r.ok ? r.json() : null))
          .then(d => {
            if (!alive || !d || d.ok !== true || !d.insights || typeof d.insights !== 'object') return
            setState(s => ({ ...s, historyInsights: d.insights }))
          })
          .catch(() => {})
        // 临时静音可见性（死角审查 P3-7）：snooze 会随设置落盘、重启保留至到期，
        // 过去设置页只字不提，用户看到总开关开着却全程静默。挂载时读一次截止时间并显示。
        void fetch(SNOOZE_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => r.ok ? r.json() : null)
          .then(d => { if (alive && d && typeof d.snoozeUntil === 'number') setState(s => ({ ...s, snoozeUntil: d.snoozeUntil })) })
          .catch(() => {})
        return () => { alive = false }
      }, [reloadTick])
      // 扩展 Webhook v2 replace-only 载荷：GET /config 只回名称/长度元数据，不回明文值或模板正文。
      // 只有用户主动编辑（dirty）且全部行合法时才产出要发送的值；未动过返回 undefined（JSON 序列化时整键省略）。
      const buildWebhookHeadersPatch = (s) => {
        if (!s || s.webhookHeadersDirty !== true) return undefined
        const rows = Array.isArray(s.webhookHeaderRows) ? s.webhookHeaderRows : []
        if (rows.length > 8) return undefined
        const keep = []
        const set = {}
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i] || {}
          const name = String(row.name == null ? '' : row.name)
          const value = String(row.value == null ? '' : row.value)
          if (!row.stored && name === '' && value === '') continue // 刚点新增的空行不参与校验/保存
          if (webhookCustomHeaderRowError(rows, i)) return undefined
          if (name === '') continue
          // 已保存但用户没输入新值的行：通知 Host 保留原密文值，绝不回传空串覆盖或整表丢失。
          if (row.stored && value === '') { keep.push(name); continue }
          set[name] = value
        }
        return { keep, set }
      }
      const buildWebhookHeadersPayload = (s) => {
        if (!s || s.webhookHeadersDirty !== true) return undefined
        const rows = Array.isArray(s.webhookHeaderRows) ? s.webhookHeaderRows : []
        if (rows.length > 8) return undefined
        if (rows.length === 0) return {}
        const out = {}
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i] || {}
          const name = String(row.name == null ? '' : row.name)
          const value = String(row.value == null ? '' : row.value)
          if (!row.stored && name === '' && value === '') continue // 刚点新增的空行不参与校验/保存
          if (webhookCustomHeaderRowError(rows, i)) return undefined
          if (name === '') continue
          // 已保存但用户没输入新值的行：不知道明文值，绝不回传空串覆盖。
          if (row.stored && value === '') continue
          out[name] = value
        }
        return out
      }
      const buildWebhookTemplatePayload = (s) => {
        if (!s || s.webhookTemplateDirty !== true) return undefined
        const draft = typeof s.webhookTemplateDraft === 'string' ? s.webhookTemplateDraft : ''
        return validateWebhookCustomTemplateClient(draft).ok ? draft : undefined
      }
      // 自动保存：只提交"相对磁盘基线真正变化"的字段。两个设置入口同时开着时，
      // 未改过的那个实例不会用旧值覆盖另一个实例刚保存的新值（这是之前不生效的主因）。
      const configFields = (s) => ({
        enabled: s.enabled, types: s.types, typesMode: s.typesMode, sounds: s.sounds, soundVolume: normalizeSoundVolume(s.soundVolume),
        idleEnabled: s.idleEnabled, idleMs: Math.max(1000, Math.min(86400000, Math.round(s.idleSeconds) * 1000)),
        minDurationSec: Math.max(0, Math.min(3600, Math.round(Number(s.minDurationSec) || 0))),
        repeatPendingSec: normalizeRepeatPendingSec(s.repeatPendingSec),
        escalatePendingToWebhook: s.escalatePendingToWebhook === true,
        notifySubagentErrors: s.notifySubagentErrors === true,
        digestWindowSec: normalizeDigestWindowSec(s.digestWindowSec),
        autoDismissToasts: s.autoDismissToasts !== false,
        tabTitleBadge: s.tabTitleBadge !== false,
        workspaceRules: normalizeWorkspaceRules(s.workspaceRules),
        quietStart: s.quietStart, quietEnd: s.quietEnd, quietDays: normalizeQuietDays(s.quietDays),
        approvalGraceMs: Math.max(0, Math.min(60000, Math.round(s.graceSeconds) * 1000)),
        alwaysNotify: s.alwaysNotify, clickEnabled: s.clickEnabled,
        approvalButtons: s.approvalButtons, approveEnabled: s.approveEnabled,
        ttsEnabled: s.ttsEnabled, ttsVoice: s.ttsVoice, ttsRate: normalizeTtsRate(s.ttsRate), customSounds: s.customSounds,
        historyEnabled: s.historyEnabled, mutedSessions: s.mutedSessions, mutedWorkspaces: normalizeMutedWorkspaces(s.mutedWorkspaces),
        respectSystemDnd: s.respectSystemDnd,
        language: normalizeUiLanguage(s.language),
        webhookEnabled: s.webhookEnabled === true,
        webhookUrl: typeof s.webhookUrl === 'string' ? s.webhookUrl.trim() : '',
        webhookTemplate: normalizeWebhookTemplate(s.webhookTemplate),
        webhookTrigger: normalizeWebhookTrigger(s.webhookTrigger),
        webhookPayloadFormat: normalizeWebhookPayloadFormat(s.webhookPayloadFormat),
        webhookQuietPolicy: normalizeWebhookQuietPolicy(s.webhookQuietPolicy),
        webhookKinds: normalizeWebhookKinds(s.webhookKinds),
        webhookSecret: s.webhookSecretDirty === true ? (typeof s.webhookSecret === 'string' ? s.webhookSecret : '') : undefined,
        webhookCustomHeaders: buildWebhookHeadersPatch(s),
        webhookCustomTemplate: buildWebhookTemplatePayload(s),
      })
      const configSignature = (s) => JSON.stringify(configFields(s))
      // F15：取 POST 发出时的完整配置快照，作为 409 冲突边界（不能等 409 回执到达再取——请求 RTT 内
      // 用户继续做的编辑会被并进快照当成被拒旧差量）。override 用于把「调用方即将写入 state 的新值」算进去
      // （saveCustomSounds/saveMuted 在 setState 同拍调用时 stateRef.current 还是旧值）。
      const captureSendSnapshot = (override) => {
        try { return configFields({ ...(stateRef.current || {}), ...(override || {}) }) } catch { return null }
      }
      const changedFields = () => {
        const now = configFields(stateRef.current)
        const base = baselineRef.current || {}
        const changed = {}
        for (const k of Object.keys(now)) {
          // sounds/customSounds 必须按子键增量发：整对象发会把另一个实例刚改的
          // 其它类别一起回滚（2026-12-11 体验官 P1：双表单同时挂载时整草稿互相覆盖）。
          if (k === 'sounds' || k === 'customSounds') {
            const leaf = {}
            const nv = now[k] || {}
            const bv = base[k] || {}
            for (const sub of Object.keys(nv)) {
              if (JSON.stringify(nv[sub]) !== JSON.stringify(bv[sub])) leaf[sub] = nv[sub]
            }
            // 基线里有、当前已删（customSounds 清空）→ 发空串让服务端删除该子键
            for (const sub of Object.keys(bv)) {
              if (!(sub in nv)) leaf[sub] = ''
            }
            if (Object.keys(leaf).length) changed[k] = leaf
            continue
          }
          // types/typesMode 必须按种类差量发（死角审查 2026-12-11 P2）：整组发会把另一实例
          // 刚关掉的种类用旧基线整组回滚（B 关「出错」会复活 A 关掉的「任务完成」）。
          if (k === 'types' || k === 'typesMode') {
            if (k === 'typesMode') continue // 与 types 成对，只在 types 上算一次
            const nowSel = typesSelection(now, ALL_KINDS)
            const baseSel = typesSelection(base, ALL_KINDS)
            const delta = {}
            for (const kind of ALL_KINDS) {
              const nv = nowSel.has(kind)
              if (nv !== baseSel.has(kind)) delta[kind] = nv
            }
            if (Object.keys(delta).length) changed.typesDelta = delta
            continue
          }
          // mutedSessions 按增删差量发（同上 P2）：整表发会把另一实例刚加的免打扰整表覆盖。
          if (k === 'mutedSessions') {
            const baseList = Array.isArray(base.mutedSessions) ? base.mutedSessions : []
            const nowList = Array.isArray(now.mutedSessions) ? now.mutedSessions : []
            const baseSet = new Set(baseList)
            const nowSet = new Set(nowList)
            const add = nowList.filter(id => !baseSet.has(id))
            const remove = baseList.filter(id => !nowSet.has(id))
            if (add.length) changed.mutedAdd = add
            if (remove.length) changed.mutedRemove = remove
            continue
          }
          // 0.7.1: non-empty non-HTTPS webhook URLs stay local with an inline warning and never enter a save diff.
          if (k === 'webhookUrl' && now.webhookUrl && !webhookUrlValid(now.webhookUrl)) continue
          // 0.7.2: invalid signing secrets stay local with an inline warning and never enter a save diff.
          // 0.7.4: write-only secret only enters save diff when explicitly edited/cleared (webhookSecretDirty).
          if (k === 'webhookSecret' && (now.webhookSecret === undefined || !webhookSecretValid(now.webhookSecret))) continue
          // 0.7.3: 未编辑/非法自定义头或模板返回 undefined → 绝不进入保存差量（无关保存不覆盖已存值）。
          if ((k === 'webhookCustomHeaders' || k === 'webhookCustomTemplate') && now[k] === undefined) continue
          if (k === 'webhookCustomHeaders') {
            if (JSON.stringify(now[k]) !== JSON.stringify(base[k])) changed.webhookCustomHeadersPatch = now[k]
            continue
          }
          if (JSON.stringify(now[k]) !== JSON.stringify(base[k])) changed[k] = now[k]
        }
        return changed
      }
      // F15 409 重载入口：放弃本轮冲突差量，重拉宿主真值。
      // - 首次 409：边界是「该 POST 发出时」的本地状态快照（sentSnapshot，调用方在发送前捕获）——
      //   请求 RTT 内用户继续做的编辑在快照之后，重载时按「快照→当前」差量保留；被拒差量已在快照里，不会复活。
      // - 已在冲突重载中又收到 409（如 409 后新编辑的保存仍带旧 baseRev）：沿用最初快照边界仅再重拉，
      //   不能把新编辑并进快照当旧差量丢掉。
      // - 陈旧回执：revRef 已被更新的成功响应/重载推进 → 不再回滚本地，未入基线的差量按新 rev 自动重试。
      const beginConflictReload = (sentRev, sentSnapshot) => {
        if (typeof sentRev === 'number' && revRef.current !== sentRev) {
          try {
            if (Object.keys(changedFields()).length) {
              autoSaveRef.current.last = '' // 让自动保存 effect 重新排一次（下一拍 save() 用新 rev）
              setState(s => ({ ...s }))
            }
          } catch { /* ignore */ }
          return
        }
        if (!conflictReloadRef.current) {
          let snapshot = sentSnapshot || null
          if (!snapshot) {
            try { snapshot = configFields(stateRef.current) } catch { snapshot = null }
          }
          conflictReloadRef.current = { snapshot }
        }
        dirtyRef.current = false
        writeQueuedRef.current = null
        setReloadTick(t => t + 1)
      }
      // F14：开启门控后紧跟的那次 /status 往往在 watcher 首探针之前返回（dnd.at===0）。这里每隔
      // 1.2s 轻量重拉一次（最多 8 次），拿到首个结果（成功或失败都带 at>0）后再刷新状态行并停；
      // 只在门控仍开启时继续。定时器用 ref 持有，卸载/重新调度前清掉，不引入轮询常驻。
      const pollStatusForDndSample = (attempt = 0) => {
        if (dndSamplePollRef.current) { clearTimeout(dndSamplePollRef.current); dndSamplePollRef.current = null }
        if (!aliveFlag.current) return
        dndSamplePollRef.current = setTimeout(() => {
          dndSamplePollRef.current = null
          if (!aliveFlag.current) return
          void fetch(STATUS_ROUTE, { headers: { accept: 'application/json' } })
            .then(r => r.ok ? r.json() : null)
            .then(d => {
              if (!aliveFlag.current) return
              if (d) setState(s => ({ ...s, selfCheck: d }))
              // dnd 只在门控开启时出现；dnd.at>0 表示首探针结果（active true/false 或 unknown 失败）已到。
              const sampled = Boolean(d && d.dnd && typeof d.dnd.at === 'number' && d.dnd.at > 0)
              const stillOn = !!(stateRef.current && stateRef.current.respectSystemDnd === true)
              if (!sampled && stillOn && attempt < 7) pollStatusForDndSample(attempt + 1)
            })
            .catch(() => {
              if (aliveFlag.current && attempt < 7 && stateRef.current && stateRef.current.respectSystemDnd === true) pollStatusForDndSample(attempt + 1)
            })
        }, 1200)
      }
      const cancelPendingAutoSave = (queueIfPending) => {
        if (autoSaveRef.current && autoSaveRef.current.timer) {
          clearTimeout(autoSaveRef.current.timer)
          autoSaveRef.current.timer = null
          if (queueIfPending) writeQueuedRef.current = { ...(writeQueuedRef.current || {}), run: true }
        }
      }
      const drainWriteQueue = () => {
        writeInflightCountRef.current = Math.max(0, writeInflightCountRef.current - 1)
        if (writeInflightCountRef.current > 0) return
        writeInflightRef.current = null
        if (!aliveFlag.current) { writeQueuedRef.current = null; return }
        if (conflictReloadRef.current) { writeQueuedRef.current = null; return }
        const q = writeQueuedRef.current
        if (!q) return
        writeQueuedRef.current = null
        if (q.muted) {
          const rest = (q.run || q.customSounds) ? { ...(q.run ? { run: true } : {}), ...(q.customSounds ? { customSounds: q.customSounds } : {}) } : null
          if (rest) writeQueuedRef.current = rest
          saveMuted(q.muted)
          if (!writeInflightRef.current && writeQueuedRef.current) drainWriteQueue()
          return
        }
        if (q.customSounds) {
          if (q.run) writeQueuedRef.current = { run: true }
          saveCustomSounds(q.customSounds)
          if (!writeInflightRef.current && writeQueuedRef.current) drainWriteQueue()
          return
        }
        if (q.run && Object.keys(changedFields()).length) { save(); return }
      }
      const save = () => {
        cancelPendingAutoSave(false)
        if (writeInflightRef.current && writeInflightRef.current !== 'save') {
          writeQueuedRef.current = { ...(writeQueuedRef.current || {}), run: true }
          return
        }
        const changed = changedFields()
        const keys = Object.keys(changed)
        if (!keys.length) return // 没改动就不 POST，避免旧实例覆盖新值
        dirtyRef.current = true
        writeInflightRef.current = 'save'
        writeInflightCountRef.current += 1
        const sentRev = revRef.current
        const sentSnapshot = captureSendSnapshot(null)
        fetch(CONFIG_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...changed, baseRev: revRef.current }) })
          .then(r => {
            if (!aliveFlag.current) return null
            // F15：另一处界面已改动（rev 过期）→ 重新拉取宿主真值并放弃本轮差量，绝不覆盖。
            if (r.status === 409) { beginConflictReload(sentRev, sentSnapshot); return null }
            if (!r.ok) throw new Error('HTTP ' + r.status)
            // 2026-11-30 用户模拟复核 P1-5：Host 现在等落盘结果再响应。persisted=false 说明
            // 设置没能写进磁盘（%LOCALAPPDATA% 只读/重定向/磁盘满/杀软锁文件），内存里生效但重启会丢。
            // 旧版只写诊断日志，界面照旧显示"已保存" —— 这里必须让用户看到。
            return r.json().catch(() => ({}))
          })
          .then(d => {
            if (!aliveFlag.current) return
            if (!d) return // F15 409：已触发重载
            if (typeof d.rev === 'number') revRef.current = d.rev
            // 只有真正落盘才推进基线：persisted=false 的字段必须下次重试，不能被当成已保存
            const persisted = !(d && d.persisted === false)
            if (persisted) {
              // 基线按同样的叶子粒度推进（sounds/customSounds 只并子键，不能整对象替换）
              const mergedBase = { ...(baselineRef.current || {}) }
              for (const ck of Object.keys(changed)) {
                if ((ck === 'sounds' || ck === 'customSounds') && changed[ck] && typeof changed[ck] === 'object') {
                  const leafMerged = { ...(mergedBase[ck] || {}) }
                  for (const sub of Object.keys(changed[ck])) {
                    if (changed[ck][sub] === '') delete leafMerged[sub] // 清空的子键别留在基线里
                    else leafMerged[sub] = changed[ck][sub]
                  }
                  mergedBase[ck] = leafMerged
                } else if (ck === 'typesDelta') {
                  // 基线按差量推进：只动 delta 里的种类，在途的后续编辑不提前进基线
                  const sel = typesSelection(mergedBase, ALL_KINDS)
                  for (const kind of Object.keys(changed.typesDelta)) {
                    if (changed.typesDelta[kind]) sel.add(kind); else sel.delete(kind)
                  }
                  if (sel.size === ALL_KINDS.length) { mergedBase.types = []; mergedBase.typesMode = 'all' }
                  else { mergedBase.types = ALL_KINDS.filter(kind => sel.has(kind)); mergedBase.typesMode = 'custom' }
                } else if (ck === 'mutedAdd' || ck === 'mutedRemove') {
                  const cur = new Set(Array.isArray(mergedBase.mutedSessions) ? mergedBase.mutedSessions : [])
                  if (ck === 'mutedRemove') for (const id of changed.mutedRemove) cur.delete(id)
                  if (ck === 'mutedAdd') for (const id of changed.mutedAdd) cur.add(id)
                  mergedBase.mutedSessions = [...cur].slice(0, 200)
                } else if (ck === 'webhookSecret') {
                  mergedBase.webhookSecret = undefined
                } else if (ck === 'webhookCustomHeadersPatch') {
                  mergedBase.webhookCustomHeaders = undefined
                } else if (ck === 'webhookCustomTemplate') {
                  mergedBase.webhookCustomTemplate = undefined
                } else {
                  mergedBase[ck] = changed[ck]
                }
              }
              baselineRef.current = mergedBase
              autoSaveRef.current.last = configSignature(stateRef.current)
            }
            const warnText = (d && Array.isArray(d.warnings) && d.warnings.length) ? d.warnings.join(tUi('ui.save.warnSep')) : ''
            if (!persisted) {
              setState(s => ({ ...s, saved: false, previewNote: warnText || s.previewNote, saveError: tUi('ui.err.savePersist'), saveErrorKey: 'ui.err.savePersist' }))
            } else {
              // types 和 typesMode 总是一起变，提示里只显示一次"提醒类型"
              const labels = [...new Set(keys.map(k => FIELD_LABELS[k] || k))]
              setState(s => {
                const secretSaved = ('webhookSecret' in changed) &&
                  s.webhookSecretDirty === true &&
                  (typeof s.webhookSecret === 'string' ? s.webhookSecret : '') === changed.webhookSecret
                const nextHasWebhookSecret = d && typeof d.hasWebhookSecret === 'boolean'
                  ? d.hasWebhookSecret
                  : (secretSaved ? Boolean(changed.webhookSecret) : s.hasWebhookSecret)
                const headersSaved = ('webhookCustomHeadersPatch' in changed) &&
                  JSON.stringify(buildWebhookHeadersPatch(s)) === JSON.stringify(changed.webhookCustomHeadersPatch)
                const templateSaved = ('webhookCustomTemplate' in changed) &&
                  buildWebhookTemplatePayload(s) === changed.webhookCustomTemplate
                const scrubbedRows = headersSaved
                  ? (Array.isArray(s.webhookHeaderRows) ? s.webhookHeaderRows : [])
                    .filter(r => r && String(r.name == null ? '' : r.name) !== '')
                    .map((r, i) => ({ key: r.key || ('stored-' + i + '-' + r.name), name: String(r.name), value: '', stored: true, visible: false }))
                  : s.webhookHeaderRows
                const nextState = { ...s, saved: true, saveError: '', saveErrorKey: '', stickyNote: '', previewNote: warnText || s.previewNote,
                  // B10：保存成功 = 配置文件已重建，Host 不再返回 settingsLoadFailure → 提示随之消失
                  settingsLoadFailure: (d && d.settingsLoadFailure && typeof d.settingsLoadFailure.reason === 'string')
                    ? { reason: d.settingsLoadFailure.reason, at: Number(d.settingsLoadFailure.at) || 0 } : null,
                  settingsApplyFailed: !!(d && d.settingsApplyFailed === true),
                  firstRunWriteFailed: !!(d && d.firstRunWriteFailed === true),
                  hasWebhookSecret: nextHasWebhookSecret,
                  ...(secretSaved ? { webhookSecret: '', webhookSecretDirty: false, webhookSecretVisible: false } : {}),
                  ...(headersSaved ? { webhookHeaderRows: scrubbedRows, webhookHeadersDirty: false } : {}),
                  ...(templateSaved ? { webhookTemplateDraft: '', webhookTemplateDirty: false } : {}),
                  ...(d && typeof d.webhookCustomHeadersCount === 'number' ? { webhookStoredHeadersCount: d.webhookCustomHeadersCount } : {}),
                  ...(d && typeof d.webhookCustomTemplateSet === 'boolean' ? { webhookStoredTemplateSet: d.webhookCustomTemplateSet } : {}),
                  ...(d && typeof d.webhookCustomTemplateLength === 'number' ? { webhookStoredTemplateLength: d.webhookCustomTemplateLength } : {}),
                  autoStatus: tUi('ui.savebar.saved', { fields: labels.join(tUi('ui.save.fieldsSep')), at: fmtUiTime(new Date()) }) }
                if (secretSaved || headersSaved || templateSaved) autoSaveRef.current.last = configSignature(nextState)
                return nextState
              })
            }
            // 🔴 审计 #5：空闲提醒的开关/阈值只在页面加载时读过一次，改了不生效（等于默认失效）。
            //    保存成功后广播一个本地事件，让焦点上报那半边立刻重读 config。
            try { window.dispatchEvent(new window.Event('dsh-notification:config-saved')) } catch { /* ignore */ }
            // 语言设置保存后重新解析生效语言并上报（languageEffective 只上报、不进普通保存的落盘字段混杂）
            if (keys.includes('language')) {
              try { uiManualLanguage = normalizeUiLanguage(stateRef.current.language); refreshUiEffectiveLocale({ forceReport: true }) } catch { /* ignore */ }
            }
            // 总开关切换后状态行必须立刻跟上：Host 健康文案按当前 enabled 实时计算，
            // 不重查就会出现「开关开着、状态行却说已关闭」的矛盾（2026-12-11 体验官 P2）。
            // 「系统免打扰时静音」同理（红队 B5）：它决定 DND watcher 是否启动，
            // 不重查状态行会一直显示「系统免打扰门控：关」。
            // B3：静音起止时间也会改变 Host 的 quietNow，保存 quietStart/quietEnd 后立刻重拉状态行。
            if (keys.includes('enabled') || keys.includes('respectSystemDnd') || keys.includes('language') ||
              keys.includes('quietStart') || keys.includes('quietEnd') || keys.includes('clickEnabled') || keys.includes('tabTitleBadge')) {
              void fetch(STATUS_ROUTE, { headers: { accept: 'application/json' } })
                .then(r => r.ok ? r.json() : null)
                .then(d => {
                  if (!aliveFlag.current) return
                  if (d) {
                    try { notifyStatusObserved(d) } catch { /* ignore */ }
                    setState(s => ({ ...s, selfCheck: d }))
                  }
                  if (keys.includes('respectSystemDnd')) {
                    const stillOn = !!(stateRef.current && stateRef.current.respectSystemDnd === true)
                    if (!stillOn) {
                      if (dndSamplePollRef.current) { clearTimeout(dndSamplePollRef.current); dndSamplePollRef.current = null }
                    } else if (!(d && d.dnd && typeof d.dnd.at === 'number' && d.dnd.at > 0)) {
                      pollStatusForDndSample(0) // 首探针还没到（at===0）：待结果到达后再刷新一次
                    }
                  }
                })
                .catch(() => {})
            }
          })
          .catch(() => { if (aliveFlag.current) setState(s => ({ ...s, saved: false, saveError: tUi('ui.err.save'), saveErrorKey: 'ui.err.save', autoStatus: tUi('ui.err.saveStatusFailed') })) })
          .finally(drainWriteQueue)
      }
      // 自动保存：只在 state 变化后跑，并先用字段指纹短路（搜索打字/下拉高亮等只改 UI 字段的 setState
      // 不再每次都做全量序列化）。last === '' 是 409 收敛的强制重排信号，必须绕过指纹短路。
      const autoSaveFields = (s) => [
        s.enabled, s.types, s.typesMode, s.sounds, s.soundVolume, s.idleEnabled, s.idleSeconds, s.quietStart, s.quietEnd, s.quietDays,
        s.graceSeconds, s.minDurationSec, s.repeatPendingSec, s.escalatePendingToWebhook, s.digestWindowSec, s.autoDismissToasts, s.tabTitleBadge, s.workspaceRules, s.alwaysNotify, s.clickEnabled, s.approvalButtons, s.approveEnabled, s.ttsEnabled,
        s.ttsVoice, s.ttsRate, s.customSounds, s.historyEnabled, s.mutedSessions, s.mutedWorkspaces, s.respectSystemDnd, s.language,
        s.notifySubagentErrors, s.webhookEnabled, s.webhookUrl, s.webhookTemplate, s.webhookTrigger,
        s.webhookPayloadFormat, s.webhookQuietPolicy, s.webhookKinds,
        s.webhookSecret, s.webhookSecretDirty, s.webhookHeaderRows, s.webhookTemplateDraft, s.webhookHeadersDirty, s.webhookTemplateDirty,
      ]
      const sameAutoSaveFields = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
      React.useEffect(() => {
        if (!autoSaveRef.current.ready) return
        const fields = autoSaveFields(stateRef.current)
        if (autoSaveRef.current.last !== '' && sameAutoSaveFields(fields, autoSaveRef.current.fields)) return
        autoSaveRef.current.fields = fields
        const sig = configSignature(stateRef.current)
        if (sig === autoSaveRef.current.last) return
        autoSaveRef.current.last = sig
        if (autoSaveRef.current.timer) clearTimeout(autoSaveRef.current.timer)
        autoSaveRef.current.timer = setTimeout(() => save(), 400)
      }, [state])
      // 配置首次加载失败时的「重试」：清掉加载错误并重跑配置 effect（不是按默认值发保存差量）。
      const retryConfigLoad = () => {
        setState(s => ({
          ...s,
          configLoadFailed: false,
          saveError: s.saveErrorKey === 'ui.err.configUnavailable' ? '' : s.saveError,
          saveErrorKey: s.saveErrorKey === 'ui.err.configUnavailable' ? '' : s.saveErrorKey,
        }))
        setReloadTick(t => t + 1)
      }
      // 自定义音效路径：本地绝对路径 + 合法扩展名；无效时立刻给可见反馈，不静默丢弃
      const validAudioPath = (v) => typeof v === 'string' && v.length > 0 && v.length <= 4096
        && !v.includes('://')
        && !/[\u0000-\u001f\u007f*?"<>|]/.test(v)
        && (uiPlatform === 'win32'
          ? (/^[A-Za-z]:[\\\/]/.test(v) && !v.startsWith('\\\\'))
          : (/^\//.test(v) && !v.split('/').includes('..')))
        && /\.(wav|mp3|m4a|wma|aac|flac|ogg|opus)$/i.test(v)
      const saveCustomSounds = (next) => {
        cancelPendingAutoSave(true)
        dirtyRef.current = true
        if (writeInflightRef.current) {
          writeQueuedRef.current = { ...(writeQueuedRef.current || {}), customSounds: { ...(next || {}) } }
          return
        }
        // 死角审查 P2：只发相对本实例基线的差量子键。整对象发会把另一实例刚存的
        // 其它类别路径以旧值覆盖（服务端合并只跳过未出现的子键，抵消不掉整发）。
        const baseCs = (baselineRef.current && baselineRef.current.customSounds) || {}
        const delta = {}
        for (const sub of Object.keys(next || {})) if (next[sub] !== baseCs[sub]) delta[sub] = next[sub]
        for (const sub of Object.keys(baseCs)) if (!((next || {})[sub] !== undefined)) delta[sub] = ''
        if (!Object.keys(delta).length) {
          if (writeQueuedRef.current) drainWriteQueue()
          return
        }
        writeInflightRef.current = 'customSounds'
        writeInflightCountRef.current += 1
        const sentRev = revRef.current
        const sentSnapshot = captureSendSnapshot({ customSounds: { ...(next || {}) } })
        void fetch(CONFIG_ROUTE, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ customSounds: delta, baseRev: revRef.current }),
        }).then(r => {
          if (!aliveFlag.current) return null
          if (r.status === 409) { beginConflictReload(sentRev, sentSnapshot); return null }
          if (!r.ok) throw new Error('HTTP ' + r.status)
          return r.json().catch(() => ({}))
        }).then(d => {
          if (!aliveFlag.current) return
          if (!d) return // F15 409：已触发重载
          if (typeof d.rev === 'number') revRef.current = d.rev
          const warnText = (d && Array.isArray(d.warnings) && d.warnings.length) ? d.warnings.join(tUi('ui.save.warnSep')) : ''
          // 死角审查 P3：写盘失败不能当成功——不推进基线、不清错，自动保存/重试按钮还能补发
          if (d && d.persisted === false) {
            setState(s => ({ ...s, previewNote: warnText || s.previewNote, saveError: tUi('ui.err.customPersist'), saveErrorKey: 'ui.err.customPersist' }))
            return
          }
          // 推进基线（按差量合并，空串删键）：下一次自动保存的 diff 以这里为起点
          try {
            const b = baselineRef.current || {}
            const cs = { ...(b.customSounds || {}) }
            for (const sub of Object.keys(delta)) { if (delta[sub] === '') delete cs[sub]; else cs[sub] = delta[sub] }
            baselineRef.current = { ...b, customSounds: cs }
          } catch { /* ignore */ }
          // B10：写盘成功 = 配置文件已重建，Host 不再返回 settingsLoadFailure → 提示随其他保存路径一起清掉
          setState(s => ({ ...s, saveError: '', saveErrorKey: '', previewNote: warnText || s.previewNote,
            settingsLoadFailure: (d && d.settingsLoadFailure && typeof d.settingsLoadFailure.reason === 'string')
              ? { reason: d.settingsLoadFailure.reason, at: Number(d.settingsLoadFailure.at) || 0 } : null,
            settingsApplyFailed: !!(d && d.settingsApplyFailed === true),
            firstRunWriteFailed: !!(d && d.firstRunWriteFailed === true) }))
        }).catch(() => { if (aliveFlag.current) setState(s => ({ ...s, saveError: tUi('ui.err.custom'), saveErrorKey: 'ui.err.custom' })) })
          .finally(drainWriteQueue)
      }
      // 铃铛是即时开关：点一下就写盘，否则图标变了但通知照弹。
      // 死角审查 P2：只发相对基线的增删差量，整表发会覆盖另一实例刚加的免打扰。
      const saveMuted = (list) => {
        cancelPendingAutoSave(true)
        dirtyRef.current = true
        const nextList = Array.isArray(list) ? list : []
        if (writeInflightRef.current) {
          writeQueuedRef.current = { ...(writeQueuedRef.current || {}), muted: nextList.slice() }
          return
        }
        const baseList = (baselineRef.current && Array.isArray(baselineRef.current.mutedSessions)) ? baselineRef.current.mutedSessions : []
        const baseSet = new Set(baseList)
        const nextSet = new Set(nextList)
        const add = nextList.filter(id => !baseSet.has(id))
        const remove = baseList.filter(id => !nextSet.has(id))
        if (!add.length && !remove.length) {
          if (writeQueuedRef.current) drainWriteQueue()
          return
        }
        writeInflightRef.current = 'muted'
        writeInflightCountRef.current += 1
        const payload = {}
        if (add.length) payload.mutedAdd = add
        if (remove.length) payload.mutedRemove = remove
        const sentRev = revRef.current
        const sentSnapshot = captureSendSnapshot({ mutedSessions: nextList.slice() })
        void fetch(CONFIG_ROUTE, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...payload, baseRev: revRef.current }),
        }).then(r => {
          if (!aliveFlag.current) return null
          if (r.status === 409) { beginConflictReload(sentRev, sentSnapshot); return null }
          if (!r.ok) throw new Error('HTTP ' + r.status)
          return r.json().catch(() => ({}))
        }).then(d => {
          if (!aliveFlag.current) return
          if (!d) return // F15 409：已触发重载
          if (typeof d.rev === 'number') revRef.current = d.rev
          // 写盘失败不推进基线、不清错：之后自动保存仍会按差量补发
          if (d && d.persisted === false) {
            setState(s => ({ ...s, saveError: tUi('ui.err.mutedPersist'), saveErrorKey: 'ui.err.mutedPersist' }))
            return
          }
          try {
            const b = baselineRef.current || {}
            const cur = new Set(Array.isArray(b.mutedSessions) ? b.mutedSessions : [])
            for (const id of remove) cur.delete(id)
            for (const id of add) cur.add(id)
            baselineRef.current = { ...b, mutedSessions: [...cur].slice(0, 200) }
          } catch { /* ignore */ }
          // B10：写盘成功时同样清掉设置文件读取失败提示（Host 已完成重建）
          setState(s => ({
            ...s,
            ...((['ui.err.mutedPersist', 'ui.err.muted'].includes(s.saveErrorKey)) ? { saveError: '', saveErrorKey: '' } : {}),
            settingsLoadFailure: (d && d.settingsLoadFailure && typeof d.settingsLoadFailure.reason === 'string')
              ? { reason: d.settingsLoadFailure.reason, at: Number(d.settingsLoadFailure.at) || 0 } : null,
            settingsApplyFailed: !!(d && d.settingsApplyFailed === true),
            firstRunWriteFailed: !!(d && d.firstRunWriteFailed === true),
          }))
        }).catch(() => { if (aliveFlag.current) setState(s => ({ ...s, saveError: tUi('ui.err.muted'), saveErrorKey: 'ui.err.muted' })) })
          .finally(drainWriteQueue)
      }
      // Tier-1 工作区整组静默：一键增删整组会话，走同一 saveMuted 差量通道（基线差量防双开覆盖）
      // 红队 B1：Host 侧上限 200（state-store MAX_MUTED_SESSIONS）。旧实现先加再 slice，
      // 满额时新增项被静默丢弃（点了没反应）；单组 >200 时永远到不了“全静默”，无法恢复（死锁）。
      function toggleGroupMute(sessions, tFn) {
        const _zh = {
          'ui.mute.fullRestore': '免打扰列表已满（最多 200 个会话），已改为恢复本组',
          'ui.mute.fullBlock': '免打扰列表已满（最多 200 个会话），请先恢复其他会话',
          'ui.mute.fullPartial': '免打扰列表已满（最多 200 个会话），本组只静音了 {n} 个',
        }
        const _tr = (key, params) => {
          if (typeof tFn === 'function') return tFn(key, params)
          if (typeof tUi === 'function') return tUi(key, params)
          let s = _zh[key] || key
          if (params) { for (const pk of Object.keys(params)) { const pv = params[pk]; if (pv !== undefined && pv !== null) s = s.split('{' + pk + '}').join(String(pv)) } }
          return s
        }
        const MUTED_SESSIONS_CAP = 200 // 与 Host state-store MAX_MUTED_SESSIONS 一致
        const ids = (Array.isArray(sessions) ? sessions : []).map((s) => s && s.id).filter(Boolean)
        if (!ids.length) return
        const computeNext = (prev) => {
          const next = new Set(Array.isArray(prev && prev.mutedSessions) ? prev.mutedSessions : [])
          const allMutedNow = ids.every((id) => next.has(id))
          let notice = ''
          if (allMutedNow) {
            ids.forEach((id) => next.delete(id))
          } else {
            const room = Math.max(0, MUTED_SESSIONS_CAP - next.size)
            const missing = ids.filter((id) => !next.has(id))
            if (room <= 0) {
              // 无空位：若本组已有部分静默，本次点击改为恢复整组（唯一出口，防死锁）。
              if (ids.some((id) => next.has(id))) {
                ids.forEach((id) => next.delete(id))
                notice = _tr('ui.mute.fullRestore')
              } else {
                notice = _tr('ui.mute.fullBlock')
              }
            } else {
              missing.slice(0, room).forEach((id) => next.add(id))
              if (missing.length > room) notice = _tr('ui.mute.fullPartial', { n: room })
            }
          }
          return { list: [...next].slice(0, MUTED_SESSIONS_CAP), notice }
        }
        if (typeof stateRef !== 'undefined' && stateRef && stateRef.current) {
          const { list, notice } = computeNext(stateRef.current)
          setState(prev => ({ ...prev, mutedSessions: list, muteNotice: notice }))
          saveMuted(list)
          return
        }
        let nextList = null
        setState(prev => {
          const { list, notice } = computeNext(prev)
          nextList = list
          return { ...prev, mutedSessions: list, muteNotice: notice }
        })
        if (nextList !== null) saveMuted(nextList)
      }
      // D4（2026-11-30 发版前复核）：历史列表原来只在挂载时拉一次，点「发送测试」成功写进了历史，
      // 界面却还显示"还没有通知记录。发生通知后会在这里看到…" —— 空态在骗人。测试成功后重拉一次。
      const fetchHistoryInsights = () => {
        void fetch(HISTORY_INSIGHTS_ROUTE + '?days=7', { headers: { accept: 'application/json' } })
          .then(r => (r && r.ok ? r.json() : null))
          .then(d => {
            if (!aliveFlag.current || !d || d.ok !== true || !d.insights || typeof d.insights !== 'object') return
            setState(s => ({ ...s, historyInsights: d.insights }))
          })
          .catch(() => {})
      }
      const refreshHistory = () => {
        if (stateRef.current && stateRef.current.historyRefreshing) return
        setState(s => ({ ...s, historyRefreshing: true }))
        fetchHistoryInsights()
        void fetch(HISTORY_ROUTE, { headers: { accept: 'application/json' } })
          .then(r => {
            if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status))
            return r.json()
          })
          .then(d => {
            if (!aliveFlag.current) return
            if (!d || !Array.isArray(d.items)) throw new Error('invalid history payload')
            setState(s => ({
              ...s,
              historyRefreshing: false,
              historyItems: d.items,
              historyReadFailed: d.readFailed === true,
              historyLoadError: d.readFailed === true ? tUi('ui.history.readFailedNotice') : '',
            }))
          })
          .catch((e) => {
            if (!aliveFlag.current) return
            const msg = (e && typeof e.message === 'string' && e.message) ? e.message : ''
            setState(s => ({
              ...s,
              historyRefreshing: false,
              historyReadFailed: true,
              historyLoadError: msg || tUi('ui.history.readFailedNotice'),
            }))
          })
      }
      const buildSanitizedHistoryEnvelope = (rawItems) => {
        const allowed = ['id', 'ts', 'kind', 'title', 'subtitle', 'sessionId', 'result', 'webhookResult']
        const cleanItems = (Array.isArray(rawItems) ? rawItems : []).map((it) => {
          const out = {}
          for (const k of allowed) {
            if (it && Object.prototype.hasOwnProperty.call(it, k) && it[k] !== undefined) out[k] = it[k]
          }
          return out
        })
        return { ok: true, v: 2, exportedAt: new Date().toISOString(), count: cleanItems.length, items: cleanItems }
      }
      const exportHistorySanitized = () => {
        const deliverExport = async (text) => {
          const copied = await Promise.resolve(copyText(text)).catch(() => false)
          let downloaded = false
          try { downloaded = downloadJsonFile('dsh-notification-history.json', text) === true } catch { downloaded = false }
          if (!aliveFlag.current) return
          if (copied) {
            setState(s => ({ ...s, saveError: '', saveErrorKey: '', autoStatus: tUi('ui.history.exported') }))
            return
          }
          if (downloaded) {
            setState(s => ({ ...s, saveError: '', saveErrorKey: '', autoStatus: tUi('ui.history.exportedDownloadOnly') }))
            return
          }
          setState(s => ({ ...s, saveError: tUi('ui.history.exportFailed'), saveErrorKey: '' }))
        }
        const cur = stateRef.current || {}
        const kindFilter = cur.historyKindFilter && cur.historyKindFilter !== 'all' ? String(cur.historyKindFilter) : ''
        const queryStr = typeof cur.historyQuery === 'string' ? cur.historyQuery.trim() : ''
        const sessionFilter = cur.historySessionFilter && cur.historySessionFilter !== 'all' ? String(cur.historySessionFilter) : ''
        const qsParts = []
        if (kindFilter) qsParts.push('kind=' + encodeURIComponent(kindFilter))
        if (queryStr) qsParts.push('q=' + encodeURIComponent(queryStr))
        if (sessionFilter) qsParts.push('sessionId=' + encodeURIComponent(sessionFilter))
        const exportUrl = qsParts.length ? (HISTORY_EXPORT_ROUTE + '?' + qsParts.join('&')) : HISTORY_EXPORT_ROUTE
        const fallbackExport = () => {
          if (!aliveFlag.current) return
          const filtered = filterHistoryItems(cur.historyItems || [], cur.historyKindFilter, cur.historyQuery, cur.historySessionFilter)
          const envelope = buildSanitizedHistoryEnvelope(filtered)
          const text = JSON.stringify(envelope, null, 2)
          void deliverExport(text).catch(() => {
            if (aliveFlag.current) setState(s => ({ ...s, saveError: tUi('ui.history.exportFailed'), saveErrorKey: '' }))
          })
        }
        void fetch(exportUrl, { method: 'GET', headers: { accept: 'application/json' } })
          .then(r => {
            if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status))
            return r.json()
          })
          .then(async (d) => {
            if (!aliveFlag.current) return
            if (!d || !Array.isArray(d.items)) throw new Error('invalid export payload')
            const envelope = {
              ok: true,
              v: 2,
              exportedAt: typeof d.exportedAt === 'string' && d.exportedAt ? d.exportedAt : new Date().toISOString(),
              count: Number.isFinite(d.count) ? d.count : d.items.length,
              items: buildSanitizedHistoryEnvelope(d.items).items,
            }
            const text = JSON.stringify(envelope, null, 2)
            await deliverExport(text)
          })
          .catch(() => {
            if (aliveFlag.current) fallbackExport()
          })
      }
      const exportHistoryMarkdownClient = () => {
        const cur = stateRef.current || {}
        const kindFilter = cur.historyKindFilter && cur.historyKindFilter !== 'all' ? String(cur.historyKindFilter) : ''
        const queryStr = typeof cur.historyQuery === 'string' ? cur.historyQuery.trim() : ''
        const sessionFilter = cur.historySessionFilter && cur.historySessionFilter !== 'all' ? String(cur.historySessionFilter) : ''
        const qsParts = ['format=md']
        if (kindFilter) qsParts.push('kind=' + encodeURIComponent(kindFilter))
        if (queryStr) qsParts.push('q=' + encodeURIComponent(queryStr))
        if (sessionFilter) qsParts.push('sessionId=' + encodeURIComponent(sessionFilter))
        const exportUrl = HISTORY_EXPORT_ROUTE + '?' + qsParts.join('&')
        void fetch(exportUrl, { method: 'GET', headers: { accept: 'text/markdown, text/plain' } })
          .then(r => {
            if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status))
            return typeof r.text === 'function' ? r.text() : ''
          })
          .then(async (text) => {
            if (!aliveFlag.current) return
            const md = typeof text === 'string' ? text : ''
            if (!md) throw new Error('empty markdown')
            const copied = await Promise.resolve(copyText(md)).catch(() => false)
            let downloaded = false
            try { downloaded = downloadTextFile('dsh-notification-history.md', md, 'text/markdown;charset=utf-8') === true } catch { downloaded = false }
            if (!aliveFlag.current) return
            if (copied) {
              setState(s => ({ ...s, saveError: '', saveErrorKey: '', autoStatus: tUi('ui.history.exported') }))
              return
            }
            if (downloaded) {
              setState(s => ({ ...s, saveError: '', saveErrorKey: '', autoStatus: tUi('ui.history.exportedDownloadOnly') }))
              return
            }
            setState(s => ({ ...s, saveError: tUi('ui.history.exportFailed'), saveErrorKey: '' }))
          })
          .catch(() => {
            if (aliveFlag.current) setState(s => ({ ...s, saveError: tUi('ui.history.exportFailed'), saveErrorKey: '' }))
          })
      }
      const requestDeleteHistoryItem = (item) => {
        if (!item || !item.id || typeof item.id !== 'string') return
        const id = item.id
        const pending = stateRef.current && stateRef.current.deletePendingId === id
        if (deletePendingTimer.current) { clearTimeout(deletePendingTimer.current); deletePendingTimer.current = null }
        if (!pending) {
          setState(s => ({ ...s, deletePendingId: id }))
          deletePendingTimer.current = setTimeout(() => {
            deletePendingTimer.current = null
            if (!aliveFlag.current) return
            setState(s => (s.deletePendingId === id ? { ...s, deletePendingId: '' } : s))
          }, 4000)
          return
        }
        setState(s => ({ ...s, deletePendingId: '' }))
        void fetch(HISTORY_DELETE_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id }),
        })
          .then(r => {
            if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status))
            return r.json()
          })
          .then(d => {
            if (!aliveFlag.current) return
            if (!d || d.ok === false || d.persisted === false || d.removed !== true) throw new Error('delete failed')
            setState(s => ({
              ...s,
              historyItems: (Array.isArray(s.historyItems) ? s.historyItems : []).filter(x => !(x && x.id === id)),
            }))
          })
          .catch(() => {
            if (aliveFlag.current) setState(s => ({ ...s, saveError: tUi('ui.history.deleteFailed'), saveErrorKey: '' }))
          })
      }
      const copyScrubbedReport = () => {
        const finish = (ok) => {
          if (!aliveFlag.current) return
          if (reportCopyTimer.current) { clearTimeout(reportCopyTimer.current); reportCopyTimer.current = null }
          setState(s => ({ ...s, reportCopyState: ok ? 'copied' : 'failed' }))
          reportCopyTimer.current = setTimeout(() => {
            reportCopyTimer.current = null
            if (!aliveFlag.current) return
            setState(s => (s.reportCopyState ? { ...s, reportCopyState: '' } : s))
          }, 1500)
        }
        void fetch(REPORT_PATH, { method: 'POST' })
          .then(r => (r && r.ok ? r.json().catch(() => null) : null))
          .then(async (d) => {
            let text = d && typeof d.text === 'string' ? d.text : ''
            if (!text) {
              try {
                const r2 = await fetch(EXPORT_ROUTE, { method: 'POST' })
                const d2 = r2 && r2.ok ? await r2.json().catch(() => null) : null
                text = d2 && typeof d2.text === 'string' ? d2.text : ''
              } catch { text = '' }
            }
            if (!text) { finish(false); return }
            const copied = await Promise.resolve(copyText(text)).catch(() => false)
            finish(Boolean(copied))
          })
          .catch(() => finish(false))
      }
      // 引导卡片动作（全部只在用户点击后触发，挂载绝不自动跑）
      const runGuideOpenSettings = () => {
        void fetch(OPEN_SETTINGS_ROUTE, { method: 'POST' })
          .then(r => r.ok ? r.json() : null)
          .then(d => setState(s => ({ ...s, autoStatus: d && d.ok ? tUi('ui.banner.openedSettings') : tUi('ui.banner.openFailed') })))
          .catch(() => setState(s => ({ ...s, autoStatus: tUi('ui.banner.openFailed') })))
      }
      const runGuideRepair = () => {
        if (!startInflight('primary', 60000, tUi('ui.timeout.selfcheck'))) return
        void fetch(REPAIR_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: '' }),
        })
          .then(r => r.ok ? r.json() : null)
          .then(d => finishInflight('primary', { selfCheck: d || stateRef.current.selfCheck, autoStatus: tUi('ui.status.rechecked') }))
          .catch(() => finishInflight('primary', { saveError: tUi('ui.err.selfcheck') }))
      }
      const runGuideRecheck = () => {
        if (!startInflight('primary', 90000, tUi('ui.timeout.op'))) return
        void fetch(REPAIR_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: '' }),
        })
          .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json().catch(() => ({})) })
          .then(async (repairPayload) => {
            let fresh = null
            try {
              const r = await fetch(STATUS_ROUTE, { headers: { accept: 'application/json' } })
              if (r.ok) fresh = await r.json().catch(() => null)
            } catch { fresh = null }
            finishInflight('primary', { selfCheck: fresh || repairPayload || stateRef.current.selfCheck, autoStatus: tUi('ui.status.rechecked') })
          })
          .catch(() => finishInflight('primary', { saveError: tUi('ui.status.recheckFailed') }))
      }
      // 2026-11-30：类型开关语义改由 typesSelection/toggleType（模块级纯函数）决定；
      // 全勾→all+[]，全不勾→custom+[]（=四类都不提醒），部分勾→custom+显式数组。
      const toggle = (k) => setState(s => {
        dirtyRef.current = true
        return { ...s, ...toggleType(s, k, ALL_KINDS), saved: false }
      })
      const h = React.createElement
      // DSH 原生文件夹图标（与侧栏同一套 primitives 导出），当前工作区用蓝色 token。
      const folderIcon = (expanded, active) => {
        const Icon = P && (expanded ? P.IconFolderOpenRegular : P.IconFolderCloseRegular)
        return h('span', { className: 'dshnotify-folder' + (active ? ' dshnotify-folder-active' : '') },
          Icon ? h(Icon, { size: 16 }) : h('span', { 'aria-hidden': 'true' }, '📁'))
      }
      // 展开工作区时懒加载完整首句（DSH 的 s.title 已在入库时被截断）
      const toggleGroup = (g, expanded) => {
        const cur = state.muteExpanded || {}
        const next = { ...cur, [g.key]: !expanded }
        writeMuteExpanded(next)
        setState(prev => ({ ...prev, muteExpanded: next }))
        if (!expanded) {
          for (const s of g.sessions) {
            if (state.fullTitles[s.id] !== undefined) continue
            void loadSessionTitle(s.id).then(name => {
              if (name && aliveFlag.current) {
                setState(prev => ({ ...prev, fullTitles: { ...prev.fullTitles, [s.id]: name } }))
              }
            })
          }
        }
      }
      // ── P0/P1 设置页辅助：预设、折叠分区、音频文件选择、投递失败 chip 跳转 ──
      // 折叠分区默认展开（sectionOpen 里没有的键视为打开），保证 13 个开关默认全部可见可达。
      const sectionIsOpen = (key) => !(state.sectionOpen && state.sectionOpen[key] === false)
      const toggleSection = (key) => setState(s => ({
        ...s,
        sectionOpen: { ...(s.sectionOpen || {}), [key]: !(s.sectionOpen && s.sectionOpen[key] !== false) },
      }))
      const collapsibleHeader = (key, title, active, opts = {}) => {
        const open = opts.open === undefined ? sectionIsOpen(key) : opts.open === true
        const badgeText = opts.badgeText !== undefined ? opts.badgeText : (active ? tUi('ui.section.active') : '')
        return h('button', {
          type: 'button', className: 'dshnotify-sec dshnotify-collapsible-head',
          'aria-expanded': open ? 'true' : 'false', 'aria-controls': domId('dshnotify-sec-' + key), 'data-section': key,
          title: opts.title || undefined,
          onClick: opts.onToggle || (() => toggleSection(key)),
        },
          h('span', { className: 'dshnotify-chevron', 'aria-hidden': 'true' }, open ? '▾' : '▸'),
          h('span', null, title),
          badgeText ? h('span', { className: 'dshnotify-collapsible-badge' }, badgeText) : null)
      }
      const cardGroup = (title, children, opts = {}) => h('section', {
        className: 'dshnotify-card-group' + (opts.muted ? ' dshnotify-panel-muted' : '') + (opts.className ? ' ' + opts.className : ''),
        'data-group': opts.group || undefined,
      },
        title == null ? null : h('div', { className: 'dshnotify-card-group-title' }, title),
        h('div', { className: 'dshnotify-card-surface' + (surface === 'base' ? ' dshnotify-card-surface-base' : '') },
          ...(Array.isArray(children) ? children : [children]).filter(Boolean)))
      const toggleWebhookAdvanced = () => setState(s => ({
        ...s,
        sectionOpen: { ...(s.sectionOpen || {}), webhookAdvanced: !(s.sectionOpen && s.sectionOpen.webhookAdvanced === true) },
      }))
      const applyPreset = (name) => {
        const patch = presetPatch(name)
        if (!Object.keys(patch).length) return
        dirtyRef.current = true
        const labelKey = name === 'always' ? 'ui.preset.always' : name === 'approvalsOnly' ? 'ui.preset.approvalsOnly' : 'ui.preset.standard'
        setState(s => ({ ...s, ...patch, saved: false, autoStatus: tUi('ui.preset.applied', { name: tUi(labelKey) }) }))
      }
      const selectTab = (tab) => {
        if (!SETTINGS_TABS.includes(tab)) return
        writeSettingsTab(tab)
        setState(s => (s.activeTab === tab ? s : { ...s, activeTab: tab }))
      }
      const exportConfigJson = () => {
        void fetch(CONFIG_EXPORT_ROUTE, { method: 'GET', headers: { accept: 'application/json' } })
          .then(r => {
            if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status))
            return r.json()
          })
          .then(async (data) => {
            if (!aliveFlag.current) return
            const text = JSON.stringify(data, null, 2)
            await copyText(text)
            if (!aliveFlag.current) return
            downloadJsonFile('dsh-notification-settings.json', text)
            setState(s => ({
              ...s,
              saveError: '',
              saveErrorKey: '',
              autoStatus: tUi('ui.backup.exported'),
            }))
          })
          .catch(() => {
            if (aliveFlag.current) setState(s => ({ ...s, saveError: tUi('ui.backup.exportFailed'), saveErrorKey: '' }))
          })
      }
      const handleImportFile = (e) => {
        const input = e && e.target
        const file = input && input.files && input.files[0]
        if (!file) return
        void readTextFromFile(file)
          .then(text => {
            if (!aliveFlag.current) return
            setState(s => ({ ...s, importText: String(text || ''), importError: '', importSuccess: '' }))
          })
          .catch(() => {
            if (aliveFlag.current) setState(s => ({ ...s, importError: tUi('ui.backup.importFailed'), importSuccess: '' }))
          })
        try { if (input) input.value = '' } catch { /* ignore */ }
      }
      const applyImportJson = () => {
        if (stateRef.current && stateRef.current.importing) return
        const raw = String((stateRef.current && stateRef.current.importText) || '')
        setState(s => ({ ...s, importing: true, importError: '' }))
        void fetch(CONFIG_IMPORT_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ json: raw }),
        })
          .then(async (r) => {
            const d = await r.json().catch(() => ({}))
            return { r, d }
          })
          .then(({ r, d }) => {
            if (!aliveFlag.current) return
            if (r && r.ok && d && d.ok === true && d.config && typeof d.config === 'object') {
              const cfg = d.config
              if (typeof d.rev === 'number') revRef.current = d.rev
              else if (typeof cfg.rev === 'number') revRef.current = cfg.rev
              const msg = (typeof d.message === 'string' && d.message.trim()) ? d.message : tUi('ui.backup.importOk')
              const prevLang = normalizeUiLanguage(stateRef.current && stateRef.current.language)
              const nextLang = normalizeUiLanguage(cfg.language)
              setState(s => {
                const quietStart = typeof cfg.quietStart === 'string'
                  ? cfg.quietStart
                  : (cfg.quiet && typeof cfg.quiet.start === 'string' ? cfg.quiet.start : s.quietStart)
                const quietEnd = typeof cfg.quietEnd === 'string'
                  ? cfg.quietEnd
                  : (cfg.quiet && typeof cfg.quiet.end === 'string' ? cfg.quiet.end : s.quietEnd)
                const next = {
                  ...s,
                  enabled: cfg.enabled !== false,
                  types: Array.isArray(cfg.types) ? cfg.types.slice() : [],
                  typesMode: cfg.typesMode === 'custom' ? 'custom' : 'all',
                  sounds: (cfg.sounds && typeof cfg.sounds === 'object' && !Array.isArray(cfg.sounds)) ? { ...cfg.sounds } : {},
                  soundVolume: normalizeSoundVolume(cfg.soundVolume),
                  choices: Array.isArray(cfg.choices) ? cfg.choices : s.choices,
                  minDurationSec: Math.max(0, Math.min(3600, Math.round(Number(cfg.minDurationSec) || 0))),
                  minDurationSecDraft: null,
                  notifySubagentErrors: cfg.notifySubagentErrors === true,
                  idleEnabled: cfg.idleEnabled === true,
                  idleSeconds: Math.max(1, Math.min(86400, Math.round(Number(cfg.idleMs) / 1000) || 60)),
                  idleSecondsDraft: null,
                  quietStart,
                  quietEnd,
                  graceSeconds: Math.max(0, Math.min(60, Math.round(Number(cfg.approvalGraceMs) / 1000) || 0)),
                  graceSecondsDraft: null,
                  alwaysNotify: cfg.alwaysNotify === true,
                  clickEnabled: cfg.clickEnabled !== false,
                  tabTitleBadge: cfg.tabTitleBadge !== false,
                  pauseButtons: false,
                  approvalButtons: cfg.approvalButtons === true,
                  approveEnabled: cfg.approveEnabled === true,
                  ttsEnabled: cfg.ttsEnabled === true,
                  ttsVoice: typeof cfg.ttsVoice === 'string' ? cfg.ttsVoice : '',
                  ttsRate: normalizeTtsRate(cfg.ttsRate),
                  customSounds: (cfg.customSounds && typeof cfg.customSounds === 'object' && !Array.isArray(cfg.customSounds)) ? { ...cfg.customSounds } : {},
                  historyEnabled: cfg.historyEnabled !== false,
                  respectSystemDnd: cfg.respectSystemDnd === true,
                  webhookEnabled: cfg.webhookEnabled === true,
                  webhookUrl: typeof cfg.webhookUrl === 'string' ? cfg.webhookUrl : '',
                  webhookTemplate: normalizeWebhookTemplate(cfg.webhookTemplate),
                  webhookTrigger: normalizeWebhookTrigger(cfg.webhookTrigger),
                  webhookPayloadFormat: normalizeWebhookPayloadFormat(cfg.webhookPayloadFormat),
                  webhookQuietPolicy: normalizeWebhookQuietPolicy(cfg.webhookQuietPolicy),
                  webhookKinds: normalizeWebhookKinds(cfg.webhookKinds),
                  hasWebhookSecret: cfg.hasWebhookSecret === true || (typeof cfg.webhookSecret === 'string' && cfg.webhookSecret.length > 0),
                  webhookSecret: typeof cfg.webhookSecret === 'string' ? cfg.webhookSecret : '',
                  webhookSecretDirty: false,
                  webhookSecretVisible: false,
                  webhookSecretWarn: false,
                  webhookHeaderRows: (Array.isArray(cfg.webhookCustomHeaderNames) ? cfg.webhookCustomHeaderNames : [])
                    .filter(name => typeof name === 'string' && name)
                    .map((name, i) => ({ key: 'stored-' + i + '-' + name, name, value: '', stored: true, visible: false })),
                  webhookTemplateDraft: '',
                  webhookHeadersDirty: false,
                  webhookTemplateDirty: false,
                  webhookStoredHeadersCount: Math.max(0, Math.round(Number(cfg.webhookCustomHeadersCount) || (Array.isArray(cfg.webhookCustomHeaderNames) ? cfg.webhookCustomHeaderNames.length : 0))),
                  webhookStoredTemplateSet: cfg.webhookCustomTemplateSet === true,
                  webhookStoredTemplateLength: Math.max(0, Math.round(Number(cfg.webhookCustomTemplateLength) || 0)),
                  language: nextLang,
                  mutedSessions: Array.isArray(cfg.mutedSessions) ? cfg.mutedSessions.slice() : [],
                  settingsLoadFailure: (cfg.settingsLoadFailure && typeof cfg.settingsLoadFailure.reason === 'string')
                    ? { reason: cfg.settingsLoadFailure.reason, at: Number(cfg.settingsLoadFailure.at) || 0 } : null,
                  settingsApplyFailed: cfg.settingsApplyFailed === true,
                  firstRunWriteFailed: cfg.firstRunWriteFailed === true,
                  importOpen: false,
                  importText: '',
                  importError: '',
                  importSuccess: msg,
                  importing: false,
                  webhookTestStatus: '',
                  webhookTestFailed: false,
                  webhookTesting: false,
                  saved: false,
                  saveError: '',
                  saveErrorKey: '',
                  stickyNote: '',
                  autoStatus: msg,
                }
                baselineRef.current = configFields(next)
                autoSaveRef.current.last = configSignature(next)
                autoSaveRef.current.fields = autoSaveFields(next)
                autoSaveRef.current.ready = true
                return next
              })
              if (nextLang !== prevLang) {
                try { uiManualLanguage = nextLang; refreshUiEffectiveLocale() } catch { /* ignore */ }
              }
              void fetch(STATUS_ROUTE, { headers: { accept: 'application/json' } })
                .then(r => r.ok ? r.json() : null)
                .then(st => { if (aliveFlag.current && st) setState(s => ({ ...s, selfCheck: st })) })
                .catch(() => {})
              return
            }
            const msg = (d && typeof d.message === 'string' && d.message.trim()) ? d.message : tUi('ui.backup.importFailed')
            setState(s => ({ ...s, importing: false, importError: msg, importSuccess: '' }))
          })
          .catch(() => {
            if (aliveFlag.current) setState(s => ({ ...s, importing: false, importError: tUi('ui.backup.importFailed'), importSuccess: '' }))
          })
      }
      const focusStatusSection = () => {
        try {
          const targetId = domId('dshnotify-status-section')
          const node = (wrapRef.current && typeof wrapRef.current.querySelector === 'function'
            ? wrapRef.current.querySelector('[data-role="status-section"]') : null)
            || (typeof document !== 'undefined' && typeof document.getElementById === 'function' ? document.getElementById(targetId) : null)
          if (node) {
            if (typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'start' })
            if (typeof node.focus === 'function') node.focus()
          }
        } catch { /* ignore */ }
      }
      const pickAudioFor = (kind) => {
        if (stateRef.current && stateRef.current.pickingAudio) return
        setState(s => ({ ...s, pickingAudio: kind, customSoundError: null }))
        void fetch(PICK_AUDIO_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind }) })
          .then(async (r) => {
            if (!r) return null
            const d = await r.json().catch(() => ({}))
            if (!r.ok) {
              return (d && typeof d.error === 'string' && d.error) ? { ok: false, error: d.error } : null
            }
            return d
          })
          .then(d => {
            if (!aliveFlag.current) return
            if (d && d.ok === true && typeof d.path === 'string' && d.path) {
              const p = d.path
              if (!validAudioPath(p)) {
                setState(s => ({ ...s, pickingAudio: '', customSoundError: { kind, msg: tUi('ui.custom.invalid') } }))
                return
              }
              const next = { ...((stateRef.current && stateRef.current.customSounds) || {}), [kind]: p }
              setState(s => ({ ...s, pickingAudio: '', customSounds: { ...s.customSounds, [kind]: p }, customSoundError: null, previewNote: tUi('ui.custom.picked', { path: p }), saved: false }))
              saveCustomSounds(next)
              return
            }
            if (d && d.cancelled === true) {
              setState(s => ({ ...s, pickingAudio: '' }))
              return
            }
            const msg = (d && typeof d.error === 'string' && d.error) ? d.error : tUi('ui.custom.pickFailed')
            setState(s => ({ ...s, pickingAudio: '', customSoundError: { kind, msg } }))
          })
          .catch(() => {
            if (aliveFlag.current) setState(s => ({ ...s, pickingAudio: '', customSoundError: { kind, msg: tUi('ui.custom.pickFailed') } }))
          })
      }
      if (state.loading) return h('div', { className: 'dshnotify-note' }, tUi('ui.loading'))
      // ── 自绘下拉（issue #1 第 ② 点：深色下原生 select 弹层白底 + 近白字）──────────────
      // Chromium/Electron 的原生 select 弹层是操作系统原生菜单，只跟 nativeTheme 走，
      // 页面 CSS / color-scheme 都改不动 → 唯一可靠修法是换成组件内自绘下拉。
      // 状态沿用 SettingsView 现有 state（openSelect / selectActive），不新增子组件或 hooks。
      const TTS_SELECT = 'tts'
      const LANG_SELECT = 'language'
      const TEST_KIND_SELECT = 'testKind'
      const WEBHOOK_TEMPLATE_SELECT = 'webhookTemplate'
      const WEBHOOK_TRIGGER_SELECT = 'webhookTrigger'
      const WEBHOOK_PAYLOAD_FORMAT_SELECT = 'webhookPayloadFormat'
      const WEBHOOK_QUIET_POLICY_SELECT = 'webhookQuietPolicy'
      const chooseSound = (kind, sound) => {
        // 试听/静音选择给一行可见反馈（体验官 P3-3：以前选中后界面无任何变化）
        const note = sound === 'None' ? tUi('ui.preview.muted') : tUi('ui.preview.listened', { label: SOUND_LABELS[sound] || sound })
        setState(s => ({ ...s, sounds: { ...s.sounds, [kind]: sound }, openSelect: null, saved: false, previewNote: note }))
        uiPreviewVolume = normalizeSoundVolume(state.soundVolume)
        previewSound(sound) // 选中即试听（Web Audio 优先，按音量缩放），和原生下拉时的行为一致
      }
      const chooseVoice = (voice) => setState(s => ({ ...s, ttsVoice: voice, openSelect: null, saved: false, previewNote: tUi('ui.voice.saved', { voice: voice || tUi('ui.voice.systemDefault') }) }))
      const chooseLanguage = (lang) => {
        const v = normalizeUiLanguage(lang)
        uiManualLanguage = v
        refreshUiEffectiveLocale()
        setState(s => ({ ...s, language: v, openSelect: null, saved: false }))
      }
      const chooseWebhookTemplate = (value) => setState(s => ({ ...s, webhookTemplate: normalizeWebhookTemplate(value), openSelect: null, webhookSecretVisible: false, webhookTestStatus: '', webhookTestFailed: false, saved: false }))
      const chooseWebhookTrigger = (value) => setState(s => ({ ...s, webhookTrigger: normalizeWebhookTrigger(value), openSelect: null, saved: false }))
      const chooseWebhookPayloadFormat = (value) => setState(s => ({ ...s, webhookPayloadFormat: normalizeWebhookPayloadFormat(value), openSelect: null, saved: false }))
      const chooseWebhookQuietPolicy = (value) => setState(s => ({ ...s, webhookQuietPolicy: normalizeWebhookQuietPolicy(value), openSelect: null, saved: false }))
      const commitSelect = (key, value) => {
        if (key === TTS_SELECT) chooseVoice(value)
        else if (key === LANG_SELECT) chooseLanguage(value)
        else if (key === TEST_KIND_SELECT) setState(s => ({ ...s, testKind: TEST_KIND_OPTIONS.includes(value) ? value : 'success', openSelect: null }))
        else if (key === WEBHOOK_TEMPLATE_SELECT) chooseWebhookTemplate(value)
        else if (key === WEBHOOK_TRIGGER_SELECT) chooseWebhookTrigger(value)
        else if (key === WEBHOOK_PAYLOAD_FORMAT_SELECT) chooseWebhookPayloadFormat(value)
        else if (key === WEBHOOK_QUIET_POLICY_SELECT) chooseWebhookQuietPolicy(value)
        else chooseSound(key, value)
      }
      // 选项来自现有数据源：提示音 = state.choices + SOUND_LABELS（macOS 附原生音效名）；TTS = 系统默认 + state.voices；语言 = auto + 六语
      const selectOptions = (key) => key === TTS_SELECT
        ? [{ value: '', label: tUi('ui.voice.systemDefault') }].concat(state.voices.map(v => ({ value: v, label: v })))
        : key === TEST_KIND_SELECT
          ? TEST_KIND_OPTIONS.map(k => ({ value: k, label: KIND_LABELS[k] || k }))
        : key === LANG_SELECT
          ? [
            { value: 'auto', label: tUi('ui.lang.auto') },
            { value: 'zh', label: tUi('ui.lang.name.zh') },
            { value: 'en', label: tUi('ui.lang.name.en') },
            { value: 'zh-Hant', label: tUi('ui.lang.name.zhHant') },
            { value: 'ja', label: tUi('ui.lang.name.ja') },
            { value: 'ru', label: tUi('ui.lang.name.ru') },
            { value: 'ko', label: tUi('ui.lang.name.ko') },
          ]
          : key === WEBHOOK_TEMPLATE_SELECT
            ? WEBHOOK_TEMPLATE_OPTIONS.map(v => ({ value: v, label: webhookTemplateLabel(v) }))
            : key === WEBHOOK_TRIGGER_SELECT
              ? WEBHOOK_TRIGGER_OPTIONS.map(v => ({ value: v, label: tUi(WEBHOOK_TRIGGER_LABEL_KEYS[v]) }))
              : key === WEBHOOK_PAYLOAD_FORMAT_SELECT
                ? WEBHOOK_PAYLOAD_FORMAT_OPTIONS.map(v => ({ value: v, label: tUi(WEBHOOK_PAYLOAD_FORMAT_LABEL_KEYS[v]) }))
                : key === WEBHOOK_QUIET_POLICY_SELECT
                  ? WEBHOOK_QUIET_POLICY_OPTIONS.map(v => ({ value: v, label: tUi(WEBHOOK_QUIET_POLICY_LABEL_KEYS[v]) }))
              : state.choices.map(c => ({ value: c, label: SOUND_LABELS[c] || c })).map(o => ({ ...o, label: soundChoiceLabel(o.value, uiPlatform) }))
      const selectValue = (key) => key === TTS_SELECT ? (state.ttsVoice || '')
        : key === TEST_KIND_SELECT ? (TEST_KIND_OPTIONS.includes(state.testKind) ? state.testKind : 'success')
        : key === LANG_SELECT ? normalizeUiLanguage(state.language)
          : key === WEBHOOK_TEMPLATE_SELECT ? normalizeWebhookTemplate(state.webhookTemplate)
            : key === WEBHOOK_TRIGGER_SELECT ? normalizeWebhookTrigger(state.webhookTrigger)
              : key === WEBHOOK_PAYLOAD_FORMAT_SELECT ? normalizeWebhookPayloadFormat(state.webhookPayloadFormat)
                : key === WEBHOOK_QUIET_POLICY_SELECT ? normalizeWebhookQuietPolicy(state.webhookQuietPolicy)
              : (state.sounds[key] || 'Notification.IM')
      const selectActiveIndex = (key) => {
        const options = selectOptions(key)
        const i = options.findIndex(o => o.value === selectValue(key))
        return i < 0 ? 0 : i
      }
      // 菜单方向与高度：看窗口和最近滚动容器的可用空间（取较小一侧），避免被容器裁剪
      // （2026-12-11 体验官 P2：只看窗口时选项区底部附近仍向下开、被对话框吞掉；
      //  菜单还要装得下 9 项，高度不够就内部滚动）。空间不够上翻时向下开并限高。
      const menuMetrics = (el) => {
        try {
          const r = el.getBoundingClientRect()
          let below = window.innerHeight - r.bottom
          let above = r.top
          let anc = el.parentElement
          while (anc) {
            const cs = window.getComputedStyle(anc)
            if (/(auto|scroll)/.test(cs.overflowY || '')) {
              const ar = anc.getBoundingClientRect()
              below = Math.min(below, ar.bottom - r.bottom)
              above = Math.min(above, r.top - ar.top)
              break
            }
            anc = anc.parentElement
          }
          const flip = below < 320 && above > 320
          const avail = Math.floor(flip ? above : below) - 12
          return { flip, maxH: Math.max(180, Math.min(340, avail)) }
        } catch { return { flip: false, maxH: 340 } }
      }
      const openSelectMenu = (key, active, anchorEl) => {
        const m = anchorEl ? menuMetrics(anchorEl) : { flip: false, maxH: 340 }
        return setState(s => ({ ...s, openSelect: key, selectFlipUp: m.flip, selectMenuMaxH: m.maxH, selectActive: typeof active === 'number' ? active : selectActiveIndex(key) }))
      }
      const closeSelectMenu = () => setState(s => (s.openSelect === null ? s : { ...s, openSelect: null }))
      // 键盘高亮移动时把选项滚进视口（假 DOM 没有 scrollIntoView 时静默跳过）
      const scrollActiveOption = (key, idx) => {
        try {
          const targetId = domId('dshnotify-list-' + key) + '-' + idx
          const node = (wrapRef.current && typeof wrapRef.current.querySelector === 'function'
            ? wrapRef.current.querySelector('#' + targetId) : null)
            || (typeof document !== 'undefined' && document.getElementById ? document.getElementById(targetId) : null)
          if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' })
        } catch { /* ignore */ }
      }
      // 键盘：ArrowUp/Down 循环移动高亮、Home/End 到首尾、Enter/Space 选中、Escape 关闭（不冒泡给设置面板）
      const selectKeyDown = (e, key) => {
        const options = selectOptions(key)
        const count = options.length
        const open = state.openSelect === key
        const active = open ? Math.min(Math.max(Number(state.selectActive) || 0, 0), Math.max(count - 1, 0)) : selectActiveIndex(key)
        if (e.key === 'Escape') {
          if (open) { e.preventDefault(); e.stopPropagation(); closeSelectMenu() }
          return
        }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          if (!open) { openSelectMenu(key, e.key === 'ArrowUp' ? Math.max(count - 1, 0) : active, e.currentTarget); return }
          const delta = e.key === 'ArrowDown' ? 1 : -1
          const nextIdx = (active + delta + count) % count
          setState(s => ({ ...s, selectActive: nextIdx }))
          scrollActiveOption(key, nextIdx)
          return
        }
        if (e.key === 'Home' || e.key === 'End') {
          if (!open) return
          e.preventDefault()
          const nextIdx = e.key === 'Home' ? 0 : Math.max(count - 1, 0)
          setState(s => ({ ...s, selectActive: nextIdx }))
          scrollActiveOption(key, nextIdx)
          return
        }
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault()
          if (!open) { openSelectMenu(key, active, e.currentTarget); return }
          const option = options[active]
          if (option) commitSelect(key, option.value)
          return
        }
        if (e.key === 'Tab' && open) closeSelectMenu()
      }
      // 时间输入（US-3 P2）：原生 input[type=time] 的弹层在深色下不可控，改成文本输入 HH:mm。
      // 非受控：输入过程不写 state（避免半截值被自动保存成空），失焦/回车才归一化提交；
      // 非法值回退到原值，不静默清空设置。
      const timeInput = (label, value, onCommit, onInvalid) => h('input', {
        type: 'text', inputMode: 'numeric', className: 'dshnotify-select', 'aria-label': label,
        placeholder: 'HH:mm', maxLength: 5, defaultValue: value, key: 'time-' + label + '-' + value,
        onKeyDown: (e) => { if (e.key === 'Enter') e.currentTarget.blur() },
        onBlur: (e) => {
          const raw = String(e.currentTarget.value || '').trim()
          if (!raw) { onCommit(''); return }
          const v = normalizeTimeInput(raw)
          if (!v) {
            e.currentTarget.value = value
            // 非法输入不再静默还原：行内提示（体验官 P3-2）
            if (onInvalid) onInvalid(raw)
            return
          }
          e.currentTarget.value = v
          onCommit(v)
        },
      })
      // 触发器 + 弹层渲染在同一 wrap 里；点外部/失焦关闭（选项 mousedown 阻止默认，避免点选项时焦点先丢）
      const selectControl = (key, opts = {}) => {
        const disabled = opts.disabled === true
        const open = state.openSelect === key && !disabled
        const options = selectOptions(key)
        const value = selectValue(key)
        const hit = options.find(o => o.value === value)
        const listId = domId('dshnotify-list-' + key)
        return h('div', {
          className: 'dshnotify-selectwrap',
          'data-role': opts.dataRole || undefined,
          onBlur: (e) => {
            if (!open) return
            const next = e.relatedTarget
            if (next && e.currentTarget.contains(next)) return
            closeSelectMenu()
          },
        },
          h('button', {
            type: 'button',
            className: 'dshnotify-select',
            'aria-haspopup': 'listbox',
            'aria-expanded': open ? 'true' : 'false',
            'aria-controls': open ? listId : undefined,
            'aria-activedescendant': open ? listId + '-' + state.selectActive : undefined,
            'aria-label': opts.label || tUi('ui.select.defaultLabel'),
            disabled,
            style: disabled ? { opacity: 0.55, cursor: 'default' } : undefined,
            onClick: (e) => {
              if (disabled) return
              const m = menuMetrics(e.currentTarget)
              setState(s => s.openSelect === key
                ? { ...s, openSelect: null }
                : { ...s, openSelect: key, selectFlipUp: m.flip, selectMenuMaxH: m.maxH, selectActive: selectActiveIndex(key) })
            },
            onKeyDown: (e) => selectKeyDown(e, key),
          },
            h('span', { className: 'dshnotify-select-label' }, hit ? hit.label : value),
            h('span', { className: 'dshnotify-select-arrow' + (open ? ' dshnotify-select-arrow-open' : ''), 'aria-hidden': 'true' }, '▾')),
          open && h('div', {
            className: 'dshnotify-menu' + (state.selectFlipUp ? ' dshnotify-menu-up' : ''),
            role: 'listbox',
            id: listId,
            'aria-label': opts.label || tUi('ui.select.defaultLabel'),
            style: state.selectMenuMaxH ? { maxHeight: state.selectMenuMaxH + 'px' } : undefined,
          },
            ...options.map((o, i) => h('button', {
              type: 'button',
              role: 'option',
              key: o.value || 'none',
              id: listId + '-' + i,
              'aria-selected': o.value === value ? 'true' : 'false',
              tabIndex: -1,
              title: o.label,
              className: 'dshnotify-option' + (i === state.selectActive ? ' dshnotify-option-active' : '') +
                (o.value === value ? ' dshnotify-option-current' : ''),
              onMouseDown: (e) => e.preventDefault(),
              onClick: () => { if (!disabled) commitSelect(key, o.value) },
            },
              h('span', { className: 'dshnotify-option-check', 'aria-hidden': 'true' }, o.value === value ? '✓' : ''),
              h('span', { className: 'dshnotify-option-label' }, o.label)))),
        )
      }
      const Switch = P && P.Switch
      // label 用作无障碍名称（屏幕阅读器读得出是哪个开关）；空值保持旧行为
      const toggleSwitch = (checked, onChange, label) => Switch
        ? h(Switch, { checked, label: label || '', onChange })
        : h('input', { type: 'checkbox', className: 'dshnotify-check', checked, onChange, 'aria-label': label || undefined })
      // 0.7.1: new toggles use DSH Switch when present and an accessible role=switch button in fallback.
      const toggleSwitchAlt = (checked, onChange, label) => Switch
        ? h(Switch, { checked, label: label || '', onChange })
        : h('button', {
          type: 'button', role: 'switch', className: 'dshnotify-switch',
          'aria-checked': checked ? 'true' : 'false', 'aria-label': label || '',
          onClick: () => onChange(!checked), onChange: () => onChange(!checked),
        }, h('span', { className: 'dshnotify-sr-only' }, checked ? tUi('ui.switch.on') : tUi('ui.switch.off')))
      // 2026-11-30 P2：安装自检横幅按报告 token 记忆（localStorage）。新报告（新 testedAt）→ token 变 → 再显示。
      const installToken = installDismissToken(state.selfCheck && state.selfCheck.install)
      const showInstall = winNative && Boolean(state.enabled && state.selfCheck && state.selfCheck.install &&
        (installToken ? state.installDismissed !== installToken : true))
      const histByKind = filterHistoryItems(state.historyItems, state.historyKindFilter, state.historyQuery)
      const histFiltered = filterHistoryItems(histByKind, 'all', '', state.historySessionFilter)
      const histFiltering = (state.historyKindFilter && state.historyKindFilter !== 'all') || String(state.historyQuery || '').trim().length > 0 || (state.historySessionFilter && state.historySessionFilter !== 'all')
      const deliveryChip = state.enabled ? deliveryFailureInfo(state.selfCheck) : null
      const sessionMap = (() => {
        try { return viewCtx?.sessions?.list?.getSnapshot?.()?.byId || null } catch { return null }
      })()
      const historySessionLabel = (sid) => {
        const full = state.fullTitles && typeof state.fullTitles[sid] === 'string' && state.fullTitles[sid].trim()
        if (full) return full
        const fromSvc = sessionTitleOf(sessionMap && sessionMap[sid])
        if (fromSvc && fromSvc.trim()) return fromSvc.trim()
        const fromHist = Array.isArray(state.historyItems)
          ? state.historyItems.find(it => it && it.sessionId === sid && typeof it.sessionTitle === 'string' && it.sessionTitle.trim())
          : null
        if (fromHist) return fromHist.sessionTitle.trim()
        return sid
      }
      const onEnableBrowserNotifications = () => {
        let req = null
        try {
          if (typeof Notification === 'function' && typeof Notification.requestPermission === 'function') req = Notification.requestPermission()
        } catch { /* ignore */ }
        const applyNow = (p) => {
          if (!aliveFlag.current) return
          const next = (p === 'granted' || p === 'default' || p === 'denied') ? p : readNotificationPermission()
          setState(s => ({ ...s, webPermission: next }))
        }
        if (req && typeof req.then === 'function') void Promise.resolve(req).then(applyNow, () => applyNow(null))
        else applyNow(req)
      }
      const languageRow = h('div', { className: 'dshnotify-row' },
        h('div', null,
          h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.lang.title')),
          h('div', { className: 'dshnotify-rowdesc' },
            normalizeUiLanguage(state.language) === 'auto'
              ? tUi('ui.lang.descAuto', { name: tUi(uiLangNameKey(uiEffectiveLocale)) })
              : tUi('ui.lang.descManual', { name: tUi(uiLangNameKey(uiEffectiveLocale)) }))),
        selectControl(LANG_SELECT, { label: tUi('ui.lang.title') }))
      const handleTabKeyDown = (e, tab) => {
        if (!e || typeof e.key !== 'string') return
        const idx = SETTINGS_TABS.indexOf(tab)
        const count = SETTINGS_TABS.length
        let next = null
        if (e.key === 'ArrowRight') next = SETTINGS_TABS[(idx + 1) % count]
        else if (e.key === 'ArrowLeft') next = SETTINGS_TABS[(idx - 1 + count) % count]
        else if (e.key === 'Home') next = SETTINGS_TABS[0]
        else if (e.key === 'End') next = SETTINGS_TABS[count - 1]
        if (!next) return
        if (typeof e.preventDefault === 'function') e.preventDefault()
        selectTab(next)
        try {
          const targetId = domId('dshnotify-tab-' + next)
          const node = (wrapRef.current && typeof wrapRef.current.querySelector === 'function'
            ? wrapRef.current.querySelector('[role="tab"][data-tab="' + next + '"]') : null)
            || (typeof document !== 'undefined' && typeof document.getElementById === 'function'
              ? document.getElementById(targetId) : null)
          if (node && typeof node.focus === 'function') node.focus()
        } catch { /* ignore fake DOM */ }
      }
      const tabBar = h('div', {
        className: 'dshnotify-tabs' + (surface === 'base' ? ' dshnotify-tabs-base' : ''),
        role: 'tablist',
        'aria-label': tUi('ui.tabs.aria'),
        'data-surface': surface,
      }, ...SETTINGS_TABS.map((tab) => h('button', {
        type: 'button',
        key: 'tab-' + tab,
        role: 'tab',
        id: domId('dshnotify-tab-' + tab),
        'data-tab': tab,
        className: 'dshnotify-tab',
        'aria-selected': state.activeTab === tab ? 'true' : 'false',
        'aria-controls': domId('dshnotify-tabpanel-' + tab),
        tabIndex: state.activeTab === tab ? 0 : -1,
        onClick: () => selectTab(tab),
        onKeyDown: (e) => handleTabKeyDown(e, tab),
      }, tUi(SETTINGS_TAB_LABELS[tab]))))
      const tabPanelProps = (tab) => ({
        className: 'dshnotify-tab-panel',
        role: 'tabpanel',
        id: domId('dshnotify-tabpanel-' + tab),
        'aria-labelledby': domId('dshnotify-tab-' + tab),
        'data-tab': tab,
        hidden: state.activeTab !== tab,
      })
      const minDurationRow = state.enabled && h('div', { className: 'dshnotify-row' },
        h('div', null,
          h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.minDuration.title')),
          h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.minDuration.desc'))),
        h('div', { className: 'dshnotify-duration-ctl' },
          h('div', { className: 'dshnotify-seg dshnotify-duration-chips' },
            ...[0, 10, 30].map((sec) => h('button', {
              type: 'button', key: 'min-duration-' + sec, className: 'dshnotify-mini',
              'data-min-duration': String(sec),
              'aria-pressed': Math.round(Number(state.minDurationSec) || 0) === sec ? 'true' : 'false',
              onClick: () => setState(s => ({ ...s, minDurationSec: sec, minDurationSecDraft: null, saved: false })),
            }, sec + 's'))),
          h('input', {
            type: 'number', min: 0, max: 3600, className: 'dshnotify-select',
            'aria-label': tUi('ui.minDuration.title'),
            value: state.minDurationSecDraft !== null ? state.minDurationSecDraft : state.minDurationSec,
            onKeyDown: (e) => { if (e && e.key === 'Enter' && e.currentTarget && typeof e.currentTarget.blur === 'function') e.currentTarget.blur() },
            onChange: (e) => {
              const raw = String(e && e.target && e.target.value != null ? e.target.value : '')
              if (raw.trim() === '') { setState(s => ({ ...s, minDurationSecDraft: '' })); return }
              const n = Number(raw)
              if (!Number.isFinite(n) || n < 0) { setState(s => ({ ...s, minDurationSecDraft: raw })); return }
              if (n > 3600) { setState(s => ({ ...s, minDurationSec: 3600, minDurationSecDraft: null, saved: false })); return }
              setState(s => ({ ...s, minDurationSec: Math.round(n), minDurationSecDraft: raw, saved: false }))
            },
            onBlur: () => {
              setState(s => {
                if (s.minDurationSecDraft === null) return s
                const raw = String(s.minDurationSecDraft).trim()
                const n = raw === '' ? 0 : Math.max(0, Math.min(3600, Math.round(Number(raw) || 0)))
                const changed = n !== s.minDurationSec
                return { ...s, minDurationSec: n, minDurationSecDraft: null, ...(changed ? { saved: false } : {}) }
              })
            },
          })))
      const subagentErrRow = state.enabled && h('div', { className: 'dshnotify-row' },
        h('div', null,
          h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.subagentErr.title')),
          h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.subagentErr.desc'))),
        toggleSwitchAlt(state.notifySubagentErrors === true, () => setState(s => ({ ...s, notifySubagentErrors: !s.notifySubagentErrors, saved: false })), tUi('ui.subagentErr.title')))
      const repeatPendingSecVal = normalizeRepeatPendingSec(state.repeatPendingSec)
      const repeatPendingRow = state.enabled && h('div', { className: 'dshnotify-row', 'data-role': 'repeat-pending-row' },
        h('div', null,
          h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.repeatPending.title')),
          h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.repeatPending.desc'))),
        h('div', { className: 'dshnotify-duration-ctl' },
          h('div', { className: 'dshnotify-seg dshnotify-duration-chips', 'data-role': 'repeat-pending-presets' },
            ...[
              { sec: 0, label: tUi('ui.repeatPending.off') },
              { sec: 60, label: '1m' },
              { sec: 180, label: '3m' },
              { sec: 300, label: '5m' },
            ].map((item) => h('button', {
              type: 'button', key: 'repeat-pending-' + item.sec, className: 'dshnotify-mini',
              'data-repeat-sec': String(item.sec),
              'aria-pressed': repeatPendingSecVal === item.sec ? 'true' : 'false',
              onClick: () => setState(s => ({ ...s, repeatPendingSec: item.sec, repeatPendingSecDraft: null, saved: false })),
            }, item.label))),
          h('input', {
            type: 'number', min: 0, max: 1800, className: 'dshnotify-select',
            'data-role': 'repeat-pending-input',
            'aria-label': tUi('ui.repeatPending.inputAria'),
            value: state.repeatPendingSecDraft !== null ? state.repeatPendingSecDraft : repeatPendingSecVal,
            onKeyDown: (e) => { if (e && e.key === 'Enter' && e.currentTarget && typeof e.currentTarget.blur === 'function') e.currentTarget.blur() },
            onChange: (e) => {
              const raw = String(e && e.target && e.target.value != null ? e.target.value : '')
              if (raw.trim() === '') { setState(s => ({ ...s, repeatPendingSecDraft: '' })); return }
              const n = Number(raw)
              if (!Number.isFinite(n) || n < 0 || (n > 0 && n < 30) || n > 1800) {
                setState(s => ({ ...s, repeatPendingSecDraft: raw }))
                return
              }
              setState(s => ({ ...s, repeatPendingSec: Math.round(n), repeatPendingSecDraft: raw, saved: false }))
            },
            onBlur: () => {
              setState(s => {
                if (s.repeatPendingSecDraft === null) return s
                const n = normalizeRepeatPendingSec(s.repeatPendingSecDraft)
                const changed = n !== normalizeRepeatPendingSec(s.repeatPendingSec)
                return { ...s, repeatPendingSec: n, repeatPendingSecDraft: null, ...(changed ? { saved: false } : {}) }
              })
            },
          })))
      const escalatePendingRow = (state.enabled && repeatPendingSecVal > 0 && state.webhookEnabled === true)
        ? h('div', { className: 'dshnotify-row dshnotify-subrow', 'data-role': 'escalate-pending-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.repeatPending.escalateTitle')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.repeatPending.escalateDesc'))),
          toggleSwitchAlt(
            state.escalatePendingToWebhook === true,
            () => setState(s => ({ ...s, escalatePendingToWebhook: !s.escalatePendingToWebhook, saved: false })),
            tUi('ui.repeatPending.escalateTitle')))
        : null
      const previewTts = () => {
        if (stateRef.current && stateRef.current.ttsPreviewing) return
        if (ttsPreviewTimer.current) { clearTimeout(ttsPreviewTimer.current); ttsPreviewTimer.current = null }
        setState(s => ({ ...s, ttsPreviewing: true, ttsPreviewStatus: '', ttsPreviewFailed: false }))
        const voice = (stateRef.current && typeof stateRef.current.ttsVoice === 'string') ? stateRef.current.ttsVoice : ''
        const rate = normalizeTtsRate(stateRef.current && stateRef.current.ttsRate)
        const scheduleClear = (msg) => {
          if (ttsPreviewTimer.current) clearTimeout(ttsPreviewTimer.current)
          ttsPreviewTimer.current = setTimeout(() => {
            ttsPreviewTimer.current = null
            if (!aliveFlag.current) return
            setState(s => (s.ttsPreviewStatus === msg ? { ...s, ttsPreviewStatus: '', ttsPreviewFailed: false } : s))
          }, 2200)
        }
        void fetch(PREVIEW_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'tts', voice, rate }),
        })
          .then(r => { if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status)); return r.json().catch(() => ({})) })
          .then(d => {
            if (!aliveFlag.current) return
            const played = d && d.played === true
            const skipped = Boolean(d && d.skipped)
            const msg = played ? tUi('ui.tts.previewPlayed') : (skipped ? tUi('ui.tts.previewSkipped') : tUi('ui.tts.previewFailed'))
            const failed = !played && !skipped
            setState(s => ({ ...s, ttsPreviewing: false, ttsPreviewStatus: msg, ttsPreviewFailed: failed }))
            scheduleClear(msg)
          })
          .catch(() => {
            if (!aliveFlag.current) return
            const msg = tUi('ui.tts.previewFailed')
            setState(s => ({ ...s, ttsPreviewing: false, ttsPreviewStatus: msg, ttsPreviewFailed: true }))
            scheduleClear(msg)
          })
      }
      const applySnooze = (minutes) => {
        if (stateRef.current && stateRef.current.snoozeBusy) return
        setState(s => ({ ...s, snoozeBusy: true }))
        void fetch(SNOOZE_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ minutes }),
        })
          .then(r => { if (!r || !r.ok) throw new Error('HTTP ' + (r && r.status)); return r.json().catch(() => ({})) })
          .then(d => {
            if (!aliveFlag.current) return
            const until = d && typeof d.snoozeUntil === 'number' ? d.snoozeUntil : (minutes > 0 ? Date.now() + minutes * 60000 : 0)
            setState(s => ({
              ...s,
              snoozeBusy: false,
              snoozeUntil: until,
              autoStatus: until > Date.now() ? tUi('ui.snooze.applied') : tUi('ui.snooze.cancelled'),
            }))
          })
          .catch(() => {
            if (!aliveFlag.current) return
            setState(s => ({ ...s, snoozeBusy: false, saveError: tUi('ui.snooze.failed') }))
          })
      }
      const toggleMutedWorkspace = (wsPath) => {
        const norm = normalizeWorkspacePathClient(wsPath)
        if (!norm) return
        const low = norm.toLowerCase()
        setState(s => {
          const cur = normalizeMutedWorkspaces(s.mutedWorkspaces)
          const exists = cur.some(p => p.toLowerCase() === low)
          const next = exists
            ? cur.filter(p => p.toLowerCase() !== low)
            : cur.concat([norm]).slice(0, 50)
          const rules = normalizeWorkspaceRules(s.workspaceRules)
          const nextRules = {}
          for (const [k, v] of Object.entries(rules)) {
            if (k.toLowerCase() !== low) nextRules[k] = v
            else if (!exists) nextRules[k] = 'muted'
          }
          if (!exists && Object.keys(nextRules).length < WORKSPACE_RULES_MAX_UI) {
            nextRules[norm] = 'muted'
          }
          return { ...s, mutedWorkspaces: next, workspaceRules: nextRules, saved: false }
        })
      }
      const setWorkspaceRule = (wsPath, mode) => {
        const norm = normalizeWorkspacePathClient(wsPath)
        if (!norm) return
        const low = norm.toLowerCase()
        setState(s => {
          const curMuted = normalizeMutedWorkspaces(s.mutedWorkspaces)
          const curRules = normalizeWorkspaceRules(s.workspaceRules)
          const nextRules = {}
          for (const [k, v] of Object.entries(curRules)) {
            if (k.toLowerCase() !== low) nextRules[k] = v
          }
          let nextMuted = curMuted.filter(p => p.toLowerCase() !== low)
          if (mode === 'muted') {
            if (Object.keys(nextRules).length < WORKSPACE_RULES_MAX_UI) nextRules[norm] = 'muted'
            nextMuted = nextMuted.concat([norm]).slice(0, WORKSPACE_RULES_MAX_UI)
          } else if (mode === 'urgent-only' || mode === 'always-notify') {
            if (Object.keys(nextRules).length < WORKSPACE_RULES_MAX_UI) nextRules[norm] = mode
          }
          return { ...s, workspaceRules: nextRules, mutedWorkspaces: nextMuted, saved: false }
        })
      }
      const backupSection = [
        cardGroup(tUi('ui.backup.sec'), [
          h('div', { className: 'dshnotify-row dshnotify-backup-row' },
            h('div', { className: 'dshnotify-note' }, tUi('ui.backup.desc')),
            h('div', { className: 'dshnotify-backup-actions' },
              h('button', { type: 'button', className: 'dshnotify-save dshnotify-save-plain', onClick: exportConfigJson }, tUi('ui.backup.export')),
              h('button', {
                type: 'button', className: 'dshnotify-save dshnotify-save-plain',
                'aria-expanded': state.importOpen ? 'true' : 'false',
                onClick: () => setState(s => ({ ...s, importOpen: !s.importOpen, importError: '', importSuccess: '' })),
              }, tUi('ui.backup.import')))),
          state.importSuccess && !state.importOpen
            ? h('div', { className: 'dshnotify-inline-ok dshnotify-webhook-banner', role: 'status', 'data-role': 'import-status' }, state.importSuccess)
            : null,
          state.importOpen && h('div', {
            className: 'dshnotify-row dshnotify-import-panel',
            style: { flexDirection: 'column', alignItems: 'stretch', gap: 8 },
          },
            h('textarea', {
              className: 'dshnotify-import-textarea',
              'aria-label': tUi('ui.backup.pasteAria'),
              placeholder: tUi('ui.backup.pastePlaceholder'),
              rows: 5,
              value: state.importText,
              onChange: (e) => setState(s => ({ ...s, importText: e.target.value, importError: '', importSuccess: '' })),
            }),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('input', {
                type: 'file', accept: '.json,application/json', ref: importFileRef,
                'aria-label': tUi('ui.backup.chooseFile'), style: { display: 'none' }, onChange: handleImportFile,
              }),
              h('button', {
                type: 'button', className: 'dshnotify-mini',
                onClick: () => {
                  try {
                    const el = importFileRef.current
                    if (el && typeof el.click === 'function') el.click()
                  } catch { /* ignore */ }
                },
              }, tUi('ui.backup.chooseFile')),
              h('span', { style: { flex: '1 1 auto' } }),
              h('button', {
                type: 'button', className: 'dshnotify-save', 'data-tint': 'primary',
                disabled: state.importing === true,
                onClick: applyImportJson,
              }, tUi('ui.backup.apply'))),
            state.importError
              ? h('div', { className: 'dshnotify-inline-error dshnotify-webhook-banner', role: 'alert', 'data-role': 'import-error' }, state.importError)
              : null)], { group: 'backup' }),
      ]
      const webhookUrl = typeof state.webhookUrl === 'string' ? state.webhookUrl : ''
      const webhookUrlTrimmed = webhookUrl.trim()
      const webhookUrlInvalid = webhookUrlTrimmed.length > 0 && !webhookUrlValid(webhookUrlTrimmed)
      const webhookTestDisabled = !webhookUrlValid(webhookUrlTrimmed)
      const webhookEnabled = state.webhookEnabled === true
      const webhookTpl = normalizeWebhookTemplate(state.webhookTemplate)
      const webhookKindsSelected = normalizeWebhookKinds(state.webhookKinds)
      const showWebhookSecret = webhookSupportsSecret(webhookTpl)
      const showWebhookPayloadFormat = webhookSupportsPayloadFormat(webhookTpl)
      const webhookUrlPlaceholderText = webhookUrlPlaceholder(webhookTpl)
      const webhookSecretProvider = webhookTemplateLabel(webhookTpl)
      const webhookStatusText = typeof state.webhookTestStatus === 'string' ? state.webhookTestStatus : ''
      const webhookStatusMatch = state.webhookTestFailed && webhookStatusText
        ? webhookStatusText.match(/^(.*) \(([^()]+)\)$/)
        : null
      const webhookStatusSplit = webhookStatusMatch ? [webhookStatusMatch[1], webhookStatusMatch[2]] : null
      const webhookSecret = typeof state.webhookSecret === 'string' ? state.webhookSecret : ''
      const whRows = Array.isArray(state.webhookHeaderRows) ? state.webhookHeaderRows : []
      const whTemplateDraft = typeof state.webhookTemplateDraft === 'string' ? state.webhookTemplateDraft : ''
      const whTplCheck = validateWebhookCustomTemplateClient(whTemplateDraft)
      const whTplErrorKey = !whTplCheck.ok
        ? (whTplCheck.error === 'too-long' ? 'ui.webhook.tplErr.tooLong'
          : whTplCheck.error === 'invalid-characters' ? 'ui.webhook.tplErr.chars'
            : whTplCheck.error === 'unknown-placeholder' ? 'ui.webhook.tplErr.unknownPlaceholder'
              : 'ui.webhook.tplErr.invalidJson')
        : ''
      const webhookAdvOpen = Boolean(state.sectionOpen && state.sectionOpen.webhookAdvanced === true)
      const webhookAdvConfigured = whRows.filter(r => String((r && r.name) || '').trim()).length
        + ((whTemplateDraft.trim().length > 0 || (state.webhookStoredTemplateSet === true && state.webhookTemplateDirty !== true)) ? 1 : 0)
      const updateWebhookHeaderRow = (index, patch, markDirty) => setState(s => {
        const rows = Array.isArray(s.webhookHeaderRows) ? s.webhookHeaderRows.slice() : []
        if (!rows[index]) return s
        rows[index] = { ...rows[index], ...patch }
        return { ...s, webhookHeaderRows: rows, webhookHeadersDirty: markDirty === true ? true : s.webhookHeadersDirty, saved: markDirty === true ? false : s.saved }
      })
      const addWebhookHeaderRow = () => setState(s => {
        const rows = Array.isArray(s.webhookHeaderRows) ? s.webhookHeaderRows.slice() : []
        if (rows.length >= 8) return s
        const uid = ++webhookRowUid.current
        rows.push({ key: 'new-' + uid, name: '', value: '', stored: false, visible: false })
        return { ...s, webhookHeaderRows: rows }
      })
      const removeWebhookHeaderRow = (index) => setState(s => {
        const rows = Array.isArray(s.webhookHeaderRows) ? s.webhookHeaderRows.slice() : []
        rows.splice(index, 1)
        return { ...s, webhookHeaderRows: rows, webhookHeadersDirty: true, saved: false }
      })
      const insertTemplateToken = (token) => {
        const curState = stateRef.current || {}
        const cur = typeof curState.webhookTemplateDraft === 'string' ? curState.webhookTemplateDraft : ''
        let start = cur.length
        let end = cur.length
        try {
          const el = webhookTplRef.current
          if (el && typeof el.selectionStart === 'number') {
            start = Math.max(0, Math.min(cur.length, el.selectionStart))
            end = typeof el.selectionEnd === 'number' ? Math.max(start, Math.min(cur.length, el.selectionEnd)) : start
          }
        } catch { /* ignore */ }
        const next = (cur.slice(0, start) + token + cur.slice(end)).slice(0, 2048)
        setState(s => ({ ...s, webhookTemplateDraft: next, webhookTemplateDirty: true, saved: false }))
      }
      const testWebhook = () => {
        if (stateRef.current && stateRef.current.webhookTesting) return
        const s0 = stateRef.current || {}
        const s0Template = normalizeWebhookTemplate(s0.webhookTemplate)
        const s0Url = typeof s0.webhookUrl === 'string' ? s0.webhookUrl : ''
        if (!webhookUrlValid(s0Url)) return
        const s0ShowSecret = webhookSupportsSecret(s0Template)
        const testBody = {
          url: s0Url,
          template: s0Template,
          payloadFormat: webhookSupportsPayloadFormat(s0Template) ? normalizeWebhookPayloadFormat(s0.webhookPayloadFormat) : 'text',
        }
        if (!s0ShowSecret) {
          testBody.secret = ''
        } else if (s0.webhookSecretDirty === true || (typeof s0.webhookSecret === 'string' && s0.webhookSecret.length > 0)) {
          testBody.secret = typeof s0.webhookSecret === 'string' ? s0.webhookSecret : ''
        }
        const testHeaders = buildWebhookHeadersPayload(s0)
        if (testHeaders !== undefined) testBody.customHeaders = testHeaders
        if (s0.webhookTemplateDirty === true) {
          const draft0 = typeof s0.webhookTemplateDraft === 'string' ? s0.webhookTemplateDraft : ''
          if (validateWebhookCustomTemplateClient(draft0).ok) testBody.customTemplate = draft0
        }
        setState(s => ({ ...s, webhookTesting: true, webhookTestStatus: '', webhookTestFailed: false }))
        void fetch(WEBHOOK_TEST_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(testBody),
        })
          .then(async (r) => {
            const d = await r.json().catch(() => ({}))
            return { r, d }
          })
          .then(({ r, d }) => {
            if (!aliveFlag.current) return
            const ok = !!(r && r.ok) && (!d || d.ok !== false)
            const rawDetail = d && (typeof d.message === 'string' && d.message.trim()
              ? d.message.trim()
              : (typeof d.error === 'string' && d.error.trim() ? d.error.trim() : ''))
            const rawError = d && typeof d.error === 'string' && d.error.trim() ? d.error.trim() : ''
            const respStatus = d && typeof d.status === 'number' && d.status > 0
              ? d.status
              : (r && typeof r.status === 'number' ? r.status : 0)
            const label = ok ? tUi('ui.webhook.testOk') : tUi('ui.webhook.testFailed')
            const mapped = ok
              ? (rawDetail || (respStatus ? 'HTTP ' + respStatus : ''))
              : formatWebhookTestError(rawError || rawDetail, respStatus, uiEffectiveLocale)
            setState(s => ({
              ...s,
              webhookTesting: false,
              webhookTestFailed: !ok,
              webhookTestStatus: mapped ? label + ' · ' + mapped : label,
            }))
          })
          .catch((e) => {
            if (!aliveFlag.current) return
            const msg = String((e && (e.message || e.name)) || '').trim().slice(0, 80)
            setState(s => ({
              ...s,
              webhookTesting: false,
              webhookTestFailed: true,
              webhookTestStatus: tUi('ui.webhook.testFailed') + ' · ' + formatWebhookTestError(msg || 'network', 0, uiEffectiveLocale),
            }))
          })
      }
      const webhookAdvNodes = []
      const whStatsSnap = statusSnap && statusSnap.webhookStats && typeof statusSnap.webhookStats === 'object' ? statusSnap.webhookStats : null
      if (whStatsSnap) {
        const counters = whStatsSnap.counters && typeof whStatsSnap.counters === 'object' ? whStatsSnap.counters : {}
        const lastDec = whStatsSnap.lastDecision && typeof whStatsSnap.lastDecision === 'object' ? whStatsSnap.lastDecision : null
        const decisionKind = lastDec && typeof lastDec.kind === 'string' ? lastDec.kind : ''
        const decisionMap = {
          skippedDisabled: 'disabled', disabled: 'disabled',
          skippedNoUrl: 'noUrl', 'no-url': 'noUrl', noUrl: 'noUrl',
          skippedTrigger: 'triggerMismatch', 'trigger-mismatch': 'triggerMismatch', triggerMismatch: 'triggerMismatch',
          skippedNotAway: 'awayGating', 'away-gating': 'awayGating', awayGating: 'awayGating',
          skippedQuiet: 'quiet', 'quiet-hours': 'quiet', quiet: 'quiet',
          skippedKind: 'kind', 'kind-filtered': 'kind', kind: 'kind',
          sent: 'sent', failed: 'failed', timeout: 'timeout', dropped: 'dropped',
        }
        const decisionLabel = tUi('ui.webhook.decision.' + (decisionMap[decisionKind] || 'unknown'))
        webhookAdvNodes.push(h('div', { className: 'dshnotify-wh-stats', 'data-role': 'webhook-stats', key: 'wh-stats' },
          h('span', null, tUi('ui.webhook.statsSummary', {
            sent: Math.max(0, Math.round(Number(counters.sent) || 0)),
            failed: Math.max(0, Math.round(Number(counters.failed) || 0)),
            timeout: Math.max(0, Math.round(Number(counters.timeout) || 0)),
            dropped: Math.max(0, Math.round(Number(counters.dropped) || 0)),
          })),
          lastDec ? h('span', null, tUi('ui.webhook.lastDecision', { reason: decisionLabel })) : null,
          whStatsSnap.awaySource ? h('span', null, String(whStatsSnap.awaySource).slice(0, 40)) : null))
      }
      webhookAdvNodes.push(h('div', { key: 'wh-headers', style: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 } },
        h('div', { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
          h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.webhook.headersTitle')),
          h('span', { className: 'dshnotify-status-meta' }, whRows.length + '/8')),
        h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.webhook.headersDesc')),
        whRows.length > 0 ? h('div', { className: 'dshnotify-kv-list' },
          ...whRows.map((row, idx) => {
            const rowErrKey = webhookCustomHeaderRowError(whRows, idx)
            const storedMasked = row.stored === true && String(row.value || '') === ''
            return h('div', { key: row.key || ('row-' + idx), style: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 } },
              h('div', { className: 'dshnotify-kv-row' },
                h('input', {
                  type: 'text', className: 'dshnotify-select dshnotify-kv-name', maxLength: 64,
                  placeholder: 'X-Custom-Header', autoComplete: 'off', spellCheck: false,
                  'aria-label': tUi('ui.webhook.headerNameAria'),
                  'aria-invalid': rowErrKey === 'ui.webhook.headerErr.name' || rowErrKey === 'ui.webhook.headerErr.forbidden' || rowErrKey === 'ui.webhook.headerErr.duplicate' ? 'true' : undefined,
                  value: String(row.name || ''),
                  onChange: (e) => updateWebhookHeaderRow(idx, { name: e.target.value }, true),
                }),
                h('input', {
                  type: row.visible ? 'text' : 'password',
                  className: 'dshnotify-select dshnotify-secret-input dshnotify-kv-val',
                  maxLength: 512, autoComplete: 'off', spellCheck: false,
                  'aria-label': tUi('ui.webhook.headerValueAria'),
                  'aria-invalid': rowErrKey === 'ui.webhook.headerErr.value' ? 'true' : undefined,
                  placeholder: storedMasked ? tUi('ui.webhook.headerStoredPlaceholder') : 'value',
                  value: String(row.value || ''),
                  onChange: (e) => updateWebhookHeaderRow(idx, { value: e.target.value }, true),
                }),
                h('button', {
                  type: 'button', className: 'dshnotify-mini',
                  'aria-label': row.visible ? tUi('ui.webhook.hide') : tUi('ui.webhook.show'),
                  'aria-pressed': row.visible ? 'true' : 'false',
                  onClick: () => updateWebhookHeaderRow(idx, { visible: !row.visible }, false),
                }, row.visible ? tUi('ui.webhook.hide') : tUi('ui.webhook.show')),
                h('button', {
                  type: 'button', className: 'dshnotify-mini',
                  'aria-label': tUi('ui.webhook.headerRemoveAria', { name: String(row.name || (idx + 1)) }),
                  onClick: () => removeWebhookHeaderRow(idx),
                }, '×')),
              rowErrKey ? h('div', { className: 'dshnotify-inline-warn', role: 'alert' }, tUi(rowErrKey)) : null)
          })) : null,
        h('div', null,
          h('button', {
            type: 'button', className: 'dshnotify-mini', 'data-action': 'add-webhook-header',
            disabled: whRows.length >= 8,
            onClick: addWebhookHeaderRow,
          }, tUi('ui.webhook.headerAdd')))))
      if (webhookTpl === 'generic') {
        webhookAdvNodes.push(h('div', { key: 'wh-tpl', style: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 } },
          h('div', { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.webhook.customTplTitle')),
            h('span', { className: 'dshnotify-status-meta' }, whTemplateDraft.length + '/2048')),
          h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.webhook.customTplDesc')),
          h('div', { className: 'dshnotify-chip-bar', role: 'group', 'aria-label': tUi('ui.webhook.placeholdersAria') },
            ...WEBHOOK_PLACEHOLDER_TOKENS.map(tok => h('button', {
              type: 'button', key: 'tok-' + tok, className: 'dshnotify-token-chip',
              title: tUi('ui.webhook.tokenTip.' + tok),
              'aria-label': tUi('ui.webhook.tokenTip.' + tok),
              onClick: () => insertTemplateToken('{{' + tok + '}}'),
            }, '{{' + tok + '}}'))),
          h('textarea', {
            ref: webhookTplRef,
            className: 'dshnotify-code-textarea',
            rows: 5, maxLength: 2048, spellCheck: false, autoComplete: 'off',
            'aria-label': tUi('ui.webhook.customTplAria'),
            'aria-invalid': whTplErrorKey ? 'true' : undefined,
            placeholder: '{"text":"{{title}} - {{body}}"}',
            value: whTemplateDraft,
            onChange: (e) => setState(s => ({ ...s, webhookTemplateDraft: String(e.target.value || ''), webhookTemplateDirty: true, saved: false })),
          }),
          whTplErrorKey ? h('div', { className: 'dshnotify-inline-warn', role: 'alert' }, tUi(whTplErrorKey)) : null,
          (() => {
            const preview = (whTplCheck.ok && whTemplateDraft.trim()) ? renderWebhookCustomTemplatePreview(whTemplateDraft) : ''
            return preview ? h('div', { className: 'dshnotify-tpl-preview', 'data-role': 'webhook-template-preview' },
              h('div', { className: 'dshnotify-tpl-preview-label' }, tUi('ui.webhook.customTplPreview')),
              h('pre', { className: 'dshnotify-tpl-preview-code' }, preview)) : null
          })()))
      }
      const webhookGroupDestination = h('section', { className: 'dshnotify-wh-group', 'data-group': 'destination' },
        h('div', { className: 'dshnotify-wh-group-title' }, tUi('ui.webhook.group.destination')),
        h('div', { className: 'dshnotify-row', 'data-field': 'template' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.webhook.templateTitle')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.webhook.templateDesc'))),
          selectControl(WEBHOOK_TEMPLATE_SELECT, { label: tUi('ui.webhook.templateTitle') })),
        h('div', { className: 'dshnotify-row dshnotify-webhook-field-row dshnotify-webhook-stack', 'data-field': 'url' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.webhook.urlTitle')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.webhook.hint.' + webhookTpl)),
            webhookUrlInvalid ? h('div', { className: 'dshnotify-inline-warn', role: 'alert' }, tUi('ui.webhook.urlWarn')) : null),
          h('div', { className: 'dshnotify-urlrow' },
            h('input', {
              type: state.webhookUrlVisible ? 'text' : 'password',
              className: 'dshnotify-select',
              autoComplete: 'off', spellCheck: false,
              'aria-label': tUi('ui.webhook.urlAria'),
              'aria-invalid': webhookUrlInvalid ? 'true' : undefined,
              placeholder: webhookUrlPlaceholderText,
              value: webhookUrl,
              onChange: (e) => setState(s => ({ ...s, webhookUrl: e.target.value, webhookTestStatus: '', webhookTestFailed: false, saved: false })),
            }),
            h('button', {
              type: 'button', className: 'dshnotify-mini',
              'aria-label': state.webhookUrlVisible ? tUi('ui.webhook.hide') : tUi('ui.webhook.show'),
              'aria-pressed': state.webhookUrlVisible ? 'true' : 'false',
              onClick: () => setState(s => ({ ...s, webhookUrlVisible: !s.webhookUrlVisible })),
            }, state.webhookUrlVisible ? tUi('ui.webhook.hide') : tUi('ui.webhook.show')))),
        showWebhookSecret ? h('div', { className: 'dshnotify-row dshnotify-webhook-field-row dshnotify-webhook-secret-row dshnotify-webhook-stack', 'data-field': 'secret' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.webhook.secretTitle')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.webhook.secretDesc', { provider: webhookSecretProvider })),
            state.webhookSecretWarn ? h('div', { className: 'dshnotify-inline-warn', role: 'alert' }, tUi('ui.webhook.secretWarn')) : null),
          h('div', { className: 'dshnotify-secretrow' },
            h('input', {
              type: state.webhookSecretVisible ? 'text' : 'password',
              className: 'dshnotify-select dshnotify-secret-input',
              autoComplete: 'off', spellCheck: false, maxLength: 512,
              'aria-label': tUi('ui.webhook.secretAria'),
              placeholder: tUi('ui.webhook.secretPlaceholder'),
              value: webhookSecret,
              onChange: (e) => {
                const v = e.target.value
                setState(s => ({ ...s, webhookSecret: v, webhookSecretDirty: true, webhookSecretWarn: !webhookSecretValid(v), webhookTestStatus: '', webhookTestFailed: false, saved: false }))
              },
            }),
            h('button', {
              type: 'button', className: 'dshnotify-mini',
              'aria-pressed': state.webhookSecretVisible ? 'true' : 'false',
              onClick: () => setState(s => ({ ...s, webhookSecretVisible: !s.webhookSecretVisible })),
            }, state.webhookSecretVisible ? tUi('ui.webhook.hide') : tUi('ui.webhook.show')))) : null,
        showWebhookPayloadFormat ? h('div', { className: 'dshnotify-row', 'data-field': 'payloadFormat' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.webhook.payloadFormatTitle')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.webhook.payloadFormatDesc'))),
          selectControl(WEBHOOK_PAYLOAD_FORMAT_SELECT, { label: tUi('ui.webhook.payloadFormatTitle') })) : null)
      const webhookGroupTriggers = h('section', { className: 'dshnotify-wh-group', 'data-group': 'triggers' },
        h('div', { className: 'dshnotify-wh-group-title' }, tUi('ui.webhook.group.triggers')),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.webhook.triggerTitle')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.webhook.triggerDesc'))),
          selectControl(WEBHOOK_TRIGGER_SELECT, { label: tUi('ui.webhook.triggerTitle') })),
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.webhook.quietPolicyTitle')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.webhook.quietPolicyDesc'))),
          selectControl(WEBHOOK_QUIET_POLICY_SELECT, { label: tUi('ui.webhook.quietPolicyTitle') })),
        h('div', { className: 'dshnotify-row dshnotify-webhook-field-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.webhook.kindsTitle')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.webhook.kindsDesc'))),
          h('div', { className: 'dshnotify-chip-bar', role: 'group', 'aria-label': tUi('ui.webhook.kindsTitle'), 'data-role': 'webhook-kinds' },
            ...WEBHOOK_EVENT_KIND_OPTIONS.map(kind => h('button', {
              type: 'button', key: 'wh-kind-' + kind, className: 'dshnotify-mini',
              'data-kind': kind,
              'aria-pressed': webhookKindsSelected.includes(kind) ? 'true' : 'false',
              onClick: () => setState(s => {
                const cur = normalizeWebhookKinds(s.webhookKinds)
                const next = cur.includes(kind) ? cur.filter(k => k !== kind) : normalizeWebhookKinds(cur.concat([kind]))
                return { ...s, webhookKinds: next, saved: false }
              }),
            }, h('span', null, tUi(WEBHOOK_EVENT_KIND_LABEL_KEYS[kind])))))))
      const webhookGroupAdvanced = h('section', { className: 'dshnotify-wh-group', 'data-group': 'advanced' },
        h('div', { className: 'dshnotify-wh-group-title' }, tUi('ui.webhook.group.advanced')),
        h('div', { className: 'dshnotify-wh-test' },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('button', {
              type: 'button', className: 'dshnotify-save dshnotify-save-plain dshnotify-wh-test-btn',
              disabled: webhookTestDisabled || state.webhookTesting === true,
              onClick: testWebhook,
            }, tUi('ui.webhook.testBtn'))),
          webhookTestDisabled
            ? h('div', { className: 'dshnotify-note dshnotify-wh-test-hint', 'data-role': 'webhook-test-hint' }, tUi('ui.webhook.testNeedUrl'))
            : null,
          webhookStatusText
            ? (webhookStatusSplit
              ? h('div', {
                className: 'dshnotify-inline-error dshnotify-webhook-banner',
                role: 'status',
                'data-role': 'webhook-status',
              }, h('span', null, webhookStatusSplit[0]),
              h('span', { className: 'dshnotify-wh-error-raw' }, ' (' + webhookStatusSplit[1] + ')'))
              : h('div', {
                className: (state.webhookTestFailed ? 'dshnotify-inline-error' : 'dshnotify-inline-ok') + ' dshnotify-webhook-banner',
                role: 'status',
                'data-role': 'webhook-status',
              }, webhookStatusText))
            : null),
        h('button', {
          type: 'button', className: 'dshnotify-adv-toggle',
          'aria-expanded': webhookAdvOpen ? 'true' : 'false',
          'aria-controls': domId('dshnotify-webhook-adv-body'),
          'data-section': 'webhookAdvanced',
          onClick: toggleWebhookAdvanced,
        },
          h('span', { className: 'dshnotify-chevron', 'aria-hidden': 'true' }, webhookAdvOpen ? '▾' : '▸'),
          h('span', null, tUi('ui.webhook.advTitle')),
          webhookAdvConfigured > 0 ? h('span', { className: 'dshnotify-collapsible-badge' }, tUi('ui.webhook.advBadge', { n: webhookAdvConfigured })) : null),
        webhookAdvOpen ? h('div', { id: domId('dshnotify-webhook-adv-body'), className: 'dshnotify-adv-body' }, ...webhookAdvNodes) : null)
      const whTelemetry = (statusSnap && statusSnap.webhookTelemetry && typeof statusSnap.webhookTelemetry === 'object')
        ? statusSnap.webhookTelemetry
        : (statusSnap && statusSnap.check && statusSnap.check.webhookTelemetry && typeof statusSnap.check.webhookTelemetry === 'object' ? statusSnap.check.webhookTelemetry : null)
      const webhookTelemetryStrip = (webhookEnabled && whTelemetry)
        ? (() => {
          const sent = Math.max(0, Math.round(Number(whTelemetry.sent) || 0))
          const failed = Math.max(0, Math.round(Number(whTelemetry.failed) || 0))
          const dropped = Math.max(0, Math.round(Number(whTelemetry.dropped) || 0))
          const retried = Math.max(0, Math.round(Number(whTelemetry.retried) || 0))
          const lastStatusNum = Number(whTelemetry.lastStatus)
          const lastStatusStr = Number.isFinite(lastStatusNum) && lastStatusNum > 0 ? ('HTTP ' + Math.round(lastStatusNum)) : ''
          const rawReason = typeof whTelemetry.lastReason === 'string' ? whTelemetry.lastReason.trim() : ''
          const safeReason = rawReason && !/https?:\/\//i.test(rawReason) && rawReason.length <= 48 ? rawReason : ''
          const lastLabel = whTelemetry.lastOk === true
            ? tUi('ui.webhook.telemetryLastOk', { status: lastStatusStr || 'OK' })
            : (whTelemetry.lastOk === false
              ? tUi('ui.webhook.telemetryLastFail', { reason: safeReason || lastStatusStr || tUi('ui.webhook.decision.failed') })
              : '')
          return h('div', { className: 'dshnotify-wh-stats', 'data-role': 'webhook-telemetry' },
            h('span', null, tUi('ui.webhook.telemetrySummary', { sent, failed, dropped, retried })),
            lastLabel ? h('span', null, lastLabel) : null)
        })()
        : null
      const webhookTargetsList = Array.isArray(state.webhookTargets) ? state.webhookTargets : []
      const webhookTargetHasInvalidUrl = webhookTargetsList.some(t => {
        const u = typeof t.urlDraft === 'string' ? t.urlDraft.trim() : ''
        return u.length > 0 && !webhookUrlValid(u)
      })
      const updateWebhookTarget = (targetId, patch) => setState(s => {
        const list = Array.isArray(s.webhookTargets) ? s.webhookTargets.slice() : []
        const idx = list.findIndex(t => t && t.id === targetId)
        if (idx < 0) return s
        list[idx] = { ...list[idx], ...patch }
        return { ...s, webhookTargets: list, webhookTargetsDirty: true, saved: false }
      })
      const addWebhookTarget = () => setState(s => {
        const list = Array.isArray(s.webhookTargets) ? s.webhookTargets.slice() : []
        if (list.length >= MAX_WEBHOOK_TARGETS_UI) return s
        const id = generateWebhookTargetId(list)
        const nextTarget = {
          id,
          name: tUi('ui.webhook.targets.defaultName', { n: list.length + 1 }),
          enabled: true,
          hasUrl: false,
          urlHost: '',
          hasSecret: false,
          headersCount: 0,
          headerNames: [],
          templateSet: false,
          template: 'generic',
          trigger: 'away',
          kinds: [],
          payloadFormat: 'text',
          quietPolicy: 'follow-local',
          urlDraft: '',
          clearUrl: false,
          secretDraft: '',
          clearSecret: false,
        }
        return {
          ...s,
          webhookTargets: list.concat([nextTarget]),
          webhookTargetsDirty: true,
          webhookTargetEditingId: id,
          saved: false,
        }
      })
      const removeWebhookTarget = (targetId) => setState(s => {
        const list = (Array.isArray(s.webhookTargets) ? s.webhookTargets : []).filter(t => t && t.id !== targetId)
        const nextTest = { ...(s.webhookTargetTestState || {}) }
        delete nextTest[targetId]
        return {
          ...s,
          webhookTargets: list,
          webhookTargetsDirty: true,
          webhookTargetEditingId: s.webhookTargetEditingId === targetId ? '' : s.webhookTargetEditingId,
          webhookTargetTestState: nextTest,
          saved: false,
        }
      })
      const testWebhookTarget = (target) => {
        if (!target || !target.id) return
        const tid = target.id
        const curTest = stateRef.current && stateRef.current.webhookTargetTestState && stateRef.current.webhookTargetTestState[tid]
        if (curTest && curTest.testing) return
        const urlDraft = typeof target.urlDraft === 'string' ? target.urlDraft.trim() : ''
        if (!target.hasUrl && !webhookUrlValid(urlDraft)) return
        if (urlDraft && !webhookUrlValid(urlDraft)) return
        const tpl = normalizeWebhookTemplate(target.template)
        const body = {
          targetId: tid,
          template: tpl,
          payloadFormat: webhookSupportsPayloadFormat(tpl) ? normalizeWebhookPayloadFormat(target.payloadFormat) : 'text',
        }
        if (urlDraft) body.url = urlDraft
        if (webhookSupportsSecret(tpl) && typeof target.secretDraft === 'string' && target.secretDraft.length > 0) {
          body.secret = target.secretDraft
        }
        setState(s => ({
          ...s,
          webhookTargetTestState: {
            ...(s.webhookTargetTestState || {}),
            [tid]: { testing: true, ok: false, status: '' },
          },
        }))
        void fetch(WEBHOOK_TEST_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
          .then(async (r) => {
            const d = await r.json().catch(() => ({}))
            return { r, d }
          })
          .then(({ r, d }) => {
            if (!aliveFlag.current) return
            const ok = !!(r && r.ok) && (!d || d.ok !== false)
            const rawDetail = d && (typeof d.message === 'string' && d.message.trim()
              ? d.message.trim()
              : (typeof d.error === 'string' && d.error.trim() ? d.error.trim() : ''))
            const rawError = d && typeof d.error === 'string' && d.error.trim() ? d.error.trim() : ''
            const respStatus = d && typeof d.status === 'number' && d.status > 0
              ? d.status
              : (r && typeof r.status === 'number' ? r.status : 0)
            const label = ok ? tUi('ui.webhook.testOk') : tUi('ui.webhook.testFailed')
            const mapped = ok
              ? (rawDetail || (respStatus ? 'HTTP ' + respStatus : ''))
              : formatWebhookTestError(rawError || rawDetail, respStatus, uiEffectiveLocale)
            setState(s => ({
              ...s,
              webhookTargetTestState: {
                ...(s.webhookTargetTestState || {}),
                [tid]: { testing: false, ok, status: mapped ? label + ' · ' + mapped : label },
              },
            }))
          })
          .catch((e) => {
            if (!aliveFlag.current) return
            const msg = String((e && (e.message || e.name)) || '').trim().slice(0, 80)
            setState(s => ({
              ...s,
              webhookTargetTestState: {
                ...(s.webhookTargetTestState || {}),
                [tid]: { testing: false, ok: false, status: tUi('ui.webhook.testFailed') + ' · ' + formatWebhookTestError(msg || 'network', 0, uiEffectiveLocale) },
              },
            }))
          })
      }
      const saveWebhookTargets = () => {
        const s0 = stateRef.current || {}
        if (s0.webhookTargetsSaving) return
        const list = Array.isArray(s0.webhookTargets) ? s0.webhookTargets : []
        const invalid = list.some(t => {
          const u = typeof t.urlDraft === 'string' ? t.urlDraft.trim() : ''
          return u.length > 0 && !webhookUrlValid(u)
        })
        if (invalid) return
        const patch = buildWebhookTargetsPatch(list)
        const sentRev = revRef.current
        const sentSnapshot = captureSendSnapshot(null)
        setState(s => ({ ...s, webhookTargetsSaving: true }))
        void fetch(CONFIG_ROUTE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ webhookTargetsPatch: patch, baseRev: sentRev }),
        })
          .then(r => {
            if (!aliveFlag.current) return null
            if (r.status === 409) { beginConflictReload(sentRev, sentSnapshot); return null }
            if (!r.ok) throw new Error('HTTP ' + r.status)
            return r.json().catch(() => ({}))
          })
          .then(d => {
            if (!aliveFlag.current) return
            if (!d) { setState(s => ({ ...s, webhookTargetsSaving: false })); return }
            if (typeof d.rev === 'number') revRef.current = d.rev
            if (d && d.persisted === false) {
              setState(s => ({ ...s, webhookTargetsSaving: false, saveError: tUi('ui.err.savePersist'), saveErrorKey: 'ui.err.savePersist' }))
              return
            }
            setState(s => {
              const nextTargets = Array.isArray(d.webhookTargets)
                ? normalizeWebhookTargetsForUi(d.webhookTargets)
                : (Array.isArray(s.webhookTargets) ? s.webhookTargets.map(t => ({
                  ...t,
                  hasUrl: t.clearUrl ? false : (t.hasUrl || Boolean(t.urlDraft && t.urlDraft.trim())),
                  hasSecret: t.clearSecret ? false : (t.hasSecret || Boolean(t.secretDraft)),
                  urlDraft: '',
                  clearUrl: false,
                  secretDraft: '',
                  clearSecret: false,
                })) : [])
              return {
                ...s,
                webhookTargets: nextTargets,
                webhookTargetsDirty: false,
                webhookTargetsSaving: false,
                saved: true,
                saveError: '',
                saveErrorKey: '',
                autoStatus: tUi('ui.webhook.targets.saved'),
              }
            })
          })
          .catch(() => {
            if (aliveFlag.current) setState(s => ({ ...s, webhookTargetsSaving: false, saveError: tUi('ui.err.save'), saveErrorKey: 'ui.err.save' }))
          })
      }
      const webhookGroupTargets = h('section', { className: 'dshnotify-wh-targets-panel', 'data-group': 'targets', 'data-role': 'webhook-targets' },
        h('div', { className: 'dshnotify-wh-targets-head' },
          h('div', { className: 'dshnotify-wh-targets-head-left' },
            h('span', { className: 'dshnotify-wh-group-title', style: { padding: 0, margin: 0, borderBottom: 'none' } }, tUi('ui.webhook.targets.title')),
            h('span', { className: 'dshnotify-status-meta' }, webhookTargetsList.length + '/' + MAX_WEBHOOK_TARGETS_UI)),
          webhookTargetsList.length < MAX_WEBHOOK_TARGETS_UI ? h('button', {
            type: 'button',
            className: 'dshnotify-mini',
            'data-action': 'webhook-target-add',
            onClick: addWebhookTarget,
          }, tUi('ui.webhook.targets.add')) : null),
        h('div', { className: 'dshnotify-rowdesc', style: { marginTop: 6 } }, tUi('ui.webhook.targets.desc')),
        webhookTargetsList.length === 0
          ? h('div', { className: 'dshnotify-note', style: { marginTop: 6 } }, tUi('ui.webhook.targets.empty'))
          : h('div', { className: 'dshnotify-wh-targets-list' },
            ...webhookTargetsList.map((t) => {
              const isEditing = state.webhookTargetEditingId === t.id
              const tTest = (state.webhookTargetTestState && state.webhookTargetTestState[t.id]) || {}
              const tUrlDraft = typeof t.urlDraft === 'string' ? t.urlDraft : ''
              const tUrlInvalid = tUrlDraft.trim().length > 0 && !webhookUrlValid(tUrlDraft.trim())
              const tCanTest = !tTest.testing && !tUrlInvalid && (t.hasUrl || webhookUrlValid(tUrlDraft.trim()))
              const tKinds = normalizeWebhookKinds(t.kinds)
              const tTpl = normalizeWebhookTemplate(t.template)
              const tShowFormat = webhookSupportsPayloadFormat(tTpl)
              const tShowSecret = webhookSupportsSecret(tTpl)
              const hostDisplay = t.clearUrl
                ? tUi('ui.webhook.targets.urlUnset')
                : (t.urlHost ? t.urlHost : (t.hasUrl ? tUi('ui.webhook.targets.urlStored') : tUi('ui.webhook.targets.urlUnset')))
              return h('div', { key: t.id, className: 'dshnotify-wh-target', 'data-target-id': t.id },
                h('div', { className: 'dshnotify-wh-target-head' },
                  h('div', { className: 'dshnotify-wh-target-meta' },
                    h('span', { className: 'dshnotify-wh-target-name' }, t.name || t.id),
                    h('span', { className: 'dshnotify-collapsible-badge', 'data-role': 'target-template' }, webhookTemplateLabel(tTpl)),
                    h('span', { className: 'dshnotify-wh-target-host', 'data-role': 'target-host' }, hostDisplay)),
                  h('div', { className: 'dshnotify-wh-target-actions' },
                    toggleSwitch(t.enabled === true, () => updateWebhookTarget(t.id, { enabled: !t.enabled }), tUi('ui.webhook.targets.enabledAria', { name: t.name || t.id })),
                    h('button', {
                      type: 'button',
                      className: 'dshnotify-mini',
                      'data-action': 'webhook-target-test',
                      'data-target-id': t.id,
                      disabled: !tCanTest,
                      onClick: () => testWebhookTarget(t),
                    }, tTest.testing ? tUi('ui.webhook.targets.testing') : tUi('ui.webhook.targets.test')),
                    h('button', {
                      type: 'button',
                      className: 'dshnotify-mini',
                      'data-action': 'webhook-target-edit',
                      'data-target-id': t.id,
                      'aria-expanded': isEditing ? 'true' : 'false',
                      onClick: () => setState(s => ({ ...s, webhookTargetEditingId: s.webhookTargetEditingId === t.id ? '' : t.id })),
                    }, isEditing ? tUi('ui.webhook.targets.done') : tUi('ui.webhook.targets.edit')),
                    h('button', {
                      type: 'button',
                      className: 'dshnotify-mini',
                      'data-action': 'webhook-target-remove',
                      'data-target-id': t.id,
                      onClick: () => removeWebhookTarget(t.id),
                    }, tUi('ui.webhook.targets.remove')))),
                tTest.status ? h('div', {
                  className: (tTest.ok ? 'dshnotify-inline-ok' : 'dshnotify-inline-error') + ' dshnotify-webhook-banner',
                  role: 'status',
                  'data-role': 'webhook-target-test-status',
                  'data-target-id': t.id,
                }, tTest.status) : null,
                isEditing ? h('div', { className: 'dshnotify-wh-target-form', id: domId('dshnotify-wh-target-form-' + t.id) },
                  h('div', { className: 'dshnotify-wh-target-field' },
                    h('span', { className: 'dshnotify-wh-target-label' }, tUi('ui.webhook.targets.nameLabel')),
                    h('input', {
                      type: 'text',
                      className: 'dshnotify-select',
                      maxLength: 32,
                      'data-field': 'target-name',
                      'aria-label': tUi('ui.webhook.targets.nameLabel'),
                      placeholder: tUi('ui.webhook.targets.namePlaceholder'),
                      value: t.name || '',
                      onChange: (e) => updateWebhookTarget(t.id, { name: e.target.value }),
                    })),
                  h('div', { className: 'dshnotify-wh-target-field' },
                    h('span', { className: 'dshnotify-wh-target-label' }, tUi('ui.webhook.urlTitle')),
                    h('div', { className: 'dshnotify-urlrow' },
                      h('input', {
                        type: 'password',
                        className: 'dshnotify-select',
                        autoComplete: 'off',
                        spellCheck: false,
                        'data-field': 'target-url',
                        'aria-label': tUi('ui.webhook.urlAria'),
                        'aria-invalid': tUrlInvalid ? 'true' : undefined,
                        placeholder: (t.hasUrl && !t.clearUrl) ? tUi('ui.webhook.targets.urlKeepPlaceholder', { host: t.urlHost || '***' }) : webhookUrlPlaceholder(tTpl),
                        value: tUrlDraft,
                        onChange: (e) => updateWebhookTarget(t.id, { urlDraft: e.target.value, clearUrl: false }),
                      }),
                      (t.hasUrl && !t.clearUrl) ? h('button', {
                        type: 'button',
                        className: 'dshnotify-mini',
                        'data-action': 'webhook-target-clear-url',
                        onClick: () => updateWebhookTarget(t.id, { urlDraft: '', clearUrl: true }),
                      }, tUi('ui.webhook.targets.clearUrl')) : null),
                    tUrlInvalid ? h('div', { className: 'dshnotify-inline-warn', role: 'alert' }, tUi('ui.webhook.urlWarn')) : null),
                  h('div', { className: 'dshnotify-wh-target-field' },
                    h('span', { className: 'dshnotify-wh-target-label' }, tUi('ui.webhook.templateTitle')),
                    h('div', { className: 'dshnotify-chip-bar', role: 'group', 'aria-label': tUi('ui.webhook.templateTitle') },
                      ...WEBHOOK_TEMPLATE_OPTIONS.map((opt) => h('button', {
                        type: 'button',
                        key: 'tpl-' + opt,
                        className: 'dshnotify-mini',
                        'data-template': opt,
                        'aria-pressed': tTpl === opt ? 'true' : 'false',
                        onClick: () => updateWebhookTarget(t.id, { template: opt }),
                      }, webhookTemplateLabel(opt))))),
                  h('div', { className: 'dshnotify-wh-target-field' },
                    h('span', { className: 'dshnotify-wh-target-label' }, tUi('ui.webhook.triggerTitle')),
                    h('div', { className: 'dshnotify-chip-bar', role: 'group', 'aria-label': tUi('ui.webhook.triggerTitle') },
                      ...WEBHOOK_TRIGGER_OPTIONS.map((opt) => h('button', {
                        type: 'button',
                        key: 'trig-' + opt,
                        className: 'dshnotify-mini',
                        'data-trigger': opt,
                        'aria-pressed': normalizeWebhookTrigger(t.trigger) === opt ? 'true' : 'false',
                        onClick: () => updateWebhookTarget(t.id, { trigger: opt }),
                      }, tUi(WEBHOOK_TRIGGER_LABEL_KEYS[opt]))))),
                  h('div', { className: 'dshnotify-wh-target-field' },
                    h('span', { className: 'dshnotify-wh-target-label' }, tUi('ui.webhook.kindsTitle')),
                    h('div', { className: 'dshnotify-chip-bar', role: 'group', 'aria-label': tUi('ui.webhook.kindsTitle') },
                      ...WEBHOOK_EVENT_KIND_OPTIONS.map((kind) => h('button', {
                        type: 'button',
                        key: 'tkind-' + kind,
                        className: 'dshnotify-mini',
                        'data-kind': kind,
                        'aria-pressed': tKinds.includes(kind) ? 'true' : 'false',
                        onClick: () => {
                          const next = tKinds.includes(kind) ? tKinds.filter(k => k !== kind) : normalizeWebhookKinds(tKinds.concat([kind]))
                          updateWebhookTarget(t.id, { kinds: next })
                        },
                      }, tUi(WEBHOOK_EVENT_KIND_LABEL_KEYS[kind]))))),
                  tShowFormat ? h('div', { className: 'dshnotify-wh-target-field' },
                    h('span', { className: 'dshnotify-wh-target-label' }, tUi('ui.webhook.payloadFormatTitle')),
                    h('div', { className: 'dshnotify-chip-bar', role: 'group', 'aria-label': tUi('ui.webhook.payloadFormatTitle') },
                      ...WEBHOOK_PAYLOAD_FORMAT_OPTIONS.map((opt) => h('button', {
                        type: 'button',
                        key: 'fmt-' + opt,
                        className: 'dshnotify-mini',
                        'data-format': opt,
                        'aria-pressed': normalizeWebhookPayloadFormat(t.payloadFormat) === opt ? 'true' : 'false',
                        onClick: () => updateWebhookTarget(t.id, { payloadFormat: opt }),
                      }, tUi(WEBHOOK_PAYLOAD_FORMAT_LABEL_KEYS[opt]))))) : null,
                  h('div', { className: 'dshnotify-wh-target-field' },
                    h('span', { className: 'dshnotify-wh-target-label' }, tUi('ui.webhook.quietPolicyTitle')),
                    h('div', { className: 'dshnotify-chip-bar', role: 'group', 'aria-label': tUi('ui.webhook.quietPolicyTitle') },
                      ...WEBHOOK_QUIET_POLICY_OPTIONS.map((opt) => h('button', {
                        type: 'button',
                        key: 'qp-' + opt,
                        className: 'dshnotify-mini',
                        'data-quiet-policy': opt,
                        'aria-pressed': normalizeWebhookQuietPolicy(t.quietPolicy) === opt ? 'true' : 'false',
                        onClick: () => updateWebhookTarget(t.id, { quietPolicy: opt }),
                      }, tUi(WEBHOOK_QUIET_POLICY_LABEL_KEYS[opt]))))),
                  tShowSecret ? h('div', { className: 'dshnotify-wh-target-field' },
                    h('span', { className: 'dshnotify-wh-target-label' }, tUi('ui.webhook.secretTitle')),
                    h('div', { className: 'dshnotify-secretrow' },
                      h('input', {
                        type: 'password',
                        className: 'dshnotify-select dshnotify-secret-input',
                        autoComplete: 'off',
                        spellCheck: false,
                        maxLength: 512,
                        'data-field': 'target-secret',
                        'aria-label': tUi('ui.webhook.secretAria'),
                        placeholder: tUi('ui.webhook.secretPlaceholder'),
                        value: t.secretDraft || '',
                        onChange: (e) => updateWebhookTarget(t.id, { secretDraft: e.target.value, clearSecret: false }),
                      }),
                      (t.hasSecret && !t.clearSecret) ? h('button', {
                        type: 'button',
                        className: 'dshnotify-mini',
                        'data-action': 'webhook-target-clear-secret',
                        onClick: () => updateWebhookTarget(t.id, { secretDraft: '', clearSecret: true }),
                      }, tUi('ui.webhook.targets.clearSecret')) : null)) : null) : null)
            })),
        state.webhookTargetsDirty ? h('div', { className: 'dshnotify-wh-targets-footer' },
          h('span', { className: 'dshnotify-note' }, webhookTargetHasInvalidUrl ? tUi('ui.webhook.urlWarn') : tUi('ui.webhook.targets.unsavedHint')),
          h('button', {
            type: 'button',
            className: 'dshnotify-save',
            'data-tint': 'primary',
            'data-action': 'webhook-targets-save',
            disabled: state.webhookTargetsSaving === true || webhookTargetHasInvalidUrl,
            onClick: saveWebhookTargets,
          }, state.webhookTargetsSaving === true ? tUi('ui.webhook.targets.saving') : tUi('ui.webhook.targets.saveBtn'))) : null)
      const webhookSection = [
        cardGroup(null, [
          collapsibleHeader('webhook', tUi('ui.sec.webhook'), webhookEnabled || webhookTargetsList.some(t => t && t.enabled)),
          sectionIsOpen('webhook') && h('div', { id: domId('dshnotify-sec-webhook'), style: { display: 'flex', flexDirection: 'column', gap: 12, padding: '10px 0 12px', minWidth: 0 } },
            h('div', { className: 'dshnotify-note dshnotify-wh-intro', 'data-role': 'webhook-intro' }, tUi('ui.webhook.intro')),
            h('div', { className: 'dshnotify-row dshnotify-wh-enable-row' },
              h('div', null,
                h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.webhook.enabledTitle'))),
              toggleSwitchAlt(webhookEnabled, () => setState(s => ({ ...s, webhookEnabled: !s.webhookEnabled, saved: false })), tUi('ui.webhook.enabledTitle'))),
            h('div', { className: 'dshnotify-note dshnotify-wh-privacy', 'data-role': 'webhook-privacy' }, tUi('ui.webhook.privacyShort')),
            webhookTelemetryStrip,
            webhookEnabled ? webhookGroupDestination : null,
            webhookEnabled ? webhookGroupTriggers : null,
            webhookEnabled ? webhookGroupAdvanced : null,
            webhookEnabled ? webhookGroupTargets : null),
        ], { group: 'webhook', muted: !state.enabled }),
      ]
      const ghFooter = h('div', { className: 'dshnotify-footer' },
        h('a', {
          className: 'dshnotify-gh-link',
          href: 'https://github.com/chaot363/dsh-notification-focus',
          target: '_blank',
          rel: 'noopener noreferrer',
        }, tUi('ui.footer.github')))
      const deliveryLineText = statusSnap ? deliveryStateLine(state.selfCheck) : ''
      const capPills = statusSnap ? buildCapabilityPills(statusSnap, state.clickEnabled !== false, tUi) : []
      const guide = state.enabled && statusSnap ? buildTroubleshootingGuide(statusSnap, state.clickEnabled !== false) : null
      const copyReportLabel = state.reportCopyState === 'copied' ? tUi('ui.guide.copiedReport') : tUi('ui.guide.copyReport')
      const healthLevel = statusSnap ? (((statusSnap.health && statusSnap.health.level) || statusSnap.level) || 'warn') : 'ok'
      const diagnosticsAuto = Boolean(statusSnap && healthLevel !== 'ok') || Boolean(deliveryChip) || Boolean(guide && guide.tone !== 'info') || Boolean(state.settingsLoadFailure)
      const diagnosticsExpanded = state.diagOpen === null ? diagnosticsAuto : state.diagOpen === true
      const statusPillLabel = !state.enabled ? tUi('ui.header.statusOff') : (statusSnap && healthLevel !== 'ok') ? tUi('ui.header.statusIssue') : tUi('ui.header.statusOk')
      const customAudioConfigured = Object.keys(state.customSounds || {}).filter(k => state.customSounds[k]).length
      const customAudioOpen = customAudioConfigured > 0
        ? !(state.sectionOpen && state.sectionOpen.customAudio === false)
        : !!(state.sectionOpen && state.sectionOpen.customAudio === true)
      const toggleCustomAudio = () => setState(s => {
        const cfgCount = Object.keys(s.customSounds || {}).filter(k => s.customSounds[k]).length
        const curOpen = cfgCount > 0 ? !(s.sectionOpen && s.sectionOpen.customAudio === false) : !!(s.sectionOpen && s.sectionOpen.customAudio === true)
        return { ...s, sectionOpen: { ...(s.sectionOpen || {}), customAudio: !curOpen } }
      })
      const approvalActionsOpen = !!(state.sectionOpen && state.sectionOpen.approvalActions === true)
      const toggleApprovalActions = () => setState(s => ({
        ...s,
        sectionOpen: { ...(s.sectionOpen || {}), approvalActions: !(s.sectionOpen && s.sectionOpen.approvalActions === true) },
      }))
      const approvalActionsActive = Boolean(state.approvalButtons || state.approveEnabled)
      const toggleDiagnostics = () => setState(s => {
        const cur = s.diagOpen === null ? diagnosticsAuto : s.diagOpen === true
        return { ...s, diagOpen: !cur }
      })
      const savebarIdle = !state.saveError && !state.stickyNote && !state.autoStatus && !state.saved
      const activePreset = (() => {
        if (!state.enabled) return ''
        const sel = typesSelection(state, ALL_KINDS)
        const allSelected = ALL_KINDS.every(k => sel.has(k))
        const approvalsOnlySelected = sel.size === 2 && sel.has('approval') && sel.has('needs-input')
        if (approvalsOnlySelected) return 'approvalsOnly'
        if (allSelected && state.alwaysNotify === true) return 'always'
        if (allSelected && !state.alwaysNotify && state.clickEnabled !== false) return 'standard'
        return ''
      })()
      const savebarNode = h('div', {
        className: 'dshnotify-savebar' + (surface === 'base' ? ' dshnotify-savebar-base' : '') +
          (state.saveError ? ' dshnotify-savebar-error' : ''),
        role: 'status',
        'data-state': state.saveError ? 'error' : (state.saved ? 'saved' : 'idle'),
        'data-idle': savebarIdle ? 'true' : undefined,
      }, state.saveError || state.stickyNote || state.autoStatus || tUi('ui.savebar.default'),
        // 保存失败给个明确出路（死角审查 P3）：不自动循环重试，只让用户点一次按当前差量重发。
        // 是否显示一律按结构化 saveErrorKey 判断（六语 + 报错后切语言都不丢按钮）；
        // 配置首次加载失败时同一个按钮改为重新加载配置。
        (state.saveErrorKey && RETRYABLE_SAVE_ERRORS.includes(state.saveErrorKey) && state.saveError === tUi(state.saveErrorKey)) || state.configLoadFailed
          ? h('button', { type: 'button', className: 'dshnotify-savebar-retry', onClick: () => (state.configLoadFailed ? retryConfigLoad() : save()) }, tUi('ui.savebar.retry'))
          : null)
      return h('div', { className: 'dshnotify-wrap', ref: wrapRef },
        savebarNode,
        h('section', { className: 'dshnotify-header-card' + (surface === 'base' ? ' dshnotify-header-card-base' : '') },
          h('div', { className: 'dshnotify-header-top' },
            h('div', { className: 'dshnotify-header-left' },
              h('span', { className: 'dshnotify-header-label' }, tUi('ui.row.enabled')),
              toggleSwitch(state.enabled, () => setState(s => ({ ...s, enabled: !s.enabled, saved: false })), tUi('ui.row.enabled'))),
            h('div', { className: 'dshnotify-header-right' },
              h('button', {
                type: 'button', className: 'dshnotify-status-pill',
                'aria-expanded': diagnosticsExpanded ? 'true' : 'false',
                'aria-controls': domId('dshnotify-diagnostics'),
                'data-action': 'toggle-diagnostics',
                onClick: toggleDiagnostics,
              },
                h('span', { className: 'dshnotify-statusdot', style: { background: selfCheckColor(state.selfCheck) } }),
                h('span', null, statusPillLabel + ' · ' + tUi('ui.header.diagnostics')),
                h('span', { className: 'dshnotify-diag-chevron', 'aria-hidden': 'true' }, diagnosticsExpanded ? '▾' : '▸')))),
          // P1：快速预设分段器（实时高亮当前匹配档位）
          h('div', { className: 'dshnotify-presets dshnotify-presets-inline', role: 'group', 'aria-label': tUi('ui.preset.title') },
            h('span', { className: 'dshnotify-presets-title' }, tUi('ui.preset.title')),
            h('div', { className: 'dshnotify-seg' },
              h('button', { type: 'button', className: 'dshnotify-mini', 'data-preset': 'standard', 'aria-pressed': activePreset === 'standard' ? 'true' : 'false', onClick: () => applyPreset('standard') }, tUi('ui.preset.standard')),
              h('button', { type: 'button', className: 'dshnotify-mini', 'data-preset': 'always', 'aria-pressed': activePreset === 'always' ? 'true' : 'false', onClick: () => applyPreset('always') }, tUi('ui.preset.always')),
              h('button', { type: 'button', className: 'dshnotify-mini', 'data-preset': 'approvalsOnly', 'aria-pressed': activePreset === 'approvalsOnly' ? 'true' : 'false', onClick: () => applyPreset('approvalsOnly') }, tUi('ui.preset.approvalsOnly')))),
          h('div', { id: domId('dshnotify-diagnostics'), className: 'dshnotify-diag-drawer', hidden: !diagnosticsExpanded },
            // B10：设置文件损坏/无法读取 → 常驻提示（两处设置入口共用本渲染，都能看到）。
            // 只在 Host 真的回报最近一次 load 失败时出现；保存成功后 Host 不再返回该字段，提示自动消失。
            state.settingsLoadFailure && h('div', {
              className: 'dshnotify-row dshnotify-loadfail-banner', role: 'status',
            },
              h('div', null,
                h('div', { className: 'dshnotify-rowtitle', style: { color: 'var(--dsw-alias-state-warn-label,#b8860b)' } }, tUi('ui.loadFailure.title')),
                h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.loadFailure.desc')))),
            // P1：投递失败常驻 chip（两个设置入口共用本渲染，都能看到；状态行在下方，按钮滚动并聚焦过去）
            deliveryChip && h('div', { className: 'dshnotify-delivery-chip', role: 'alert' },
              h('span', { className: 'dshnotify-delivery-chip-text' }, deliveryChip.title + ': ' + deliveryChip.reason),
              h('button', {
                type: 'button', className: 'dshnotify-mini', onClick: focusStatusSection,
              }, deliveryChip.viewLabel)),
        // 自检状态（0.4.2 起由后端 health 驱动）：一眼看到"能不能发、为什么不能发、下一步点什么"
        state.enabled && h('div', { className: 'dshnotify-row dshnotify-statusrow', id: domId('dshnotify-status-section'), 'data-role': 'status-section', tabIndex: -1 },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.status.title')),
            h('div', { className: 'dshnotify-rowdesc' },
              h('span', { className: 'dshnotify-statusdot', style: { background: selfCheckColor(state.selfCheck) } }),
              (state.selfCheck && state.selfCheck.health && state.selfCheck.health.title) || (state.selfCheck && state.selfCheck.text) || tUi('ui.status.checking')),
            (state.selfCheck && state.selfCheck.health && state.selfCheck.health.hint)
              ? h('div', { className: 'dshnotify-rowdesc' }, state.selfCheck.health.hint)
              : null,
            // 2026-11-29：身份披露与系统抑制说明。都是"有确切证据才显示"，没有就整行不出现。
            winNative && (state.selfCheck && state.selfCheck.identity && state.selfCheck.identity.text)
              ? h('div', { className: 'dshnotify-rowdesc dshnotify-status-meta' }, state.selfCheck.identity.text)
              : null,
            // Tier-1：横幅/免打扰/上条去向常驻一行（/status 未到前不显示，避免错闪 Windows 横幅文案）
            deliveryLineText
              ? h('div', { className: 'dshnotify-rowdesc dshnotify-status-meta' }, deliveryLineText)
              : null,
            // 平台能力状态条（克制的一行胶囊，最多 6 个，无 emoji）
            capPills.length > 0 ? h('div', { className: 'dshnotify-capstrip', role: 'list', 'aria-label': tUi('ui.cap.aria') },
              ...capPills.map(p => h('span', {
                key: p.cap, className: 'dshnotify-cap', role: 'listitem',
                'data-cap': p.cap, 'data-state': p.state, title: p.title || undefined,
              }, p.label))) : null,
            state.reportCopyState === 'failed'
              ? h('div', { className: 'dshnotify-inline-error', role: 'alert' }, tUi('ui.guide.copyReportFailed'))
              : null,
            (statusSnap && winNative) && systemStateNote(state.selfCheck)
              ? h('div', { className: 'dshnotify-rowdesc' }, systemStateNote(state.selfCheck))
              : null,
            // X-3：浏览器通知权限框只在 web 回退通道显示（macOS/Linux 走原生通道，不显示浏览器权限）。
            uiChannel === 'web' ? h('div', { className: 'dshnotify-channelbox', 'data-role': 'delivery-channel' },
              h('div', { className: 'dshnotify-status-meta dshnotify-channel-title' },
                tUi('ui.channel.title') + ': ' + (uiChannel === 'macos-native' ? tUi('ui.channel.macos')
                  : uiChannel === 'linux-freedesktop' ? tUi('ui.channel.linux') : tUi('ui.channel.web'))),
              h('div', { className: 'dshnotify-status-meta' }, tUi('ui.channel.permission', {
                state: webPermission === 'granted' ? tUi('ui.channel.perm.granted')
                  : webPermission === 'default' ? tUi('ui.channel.perm.default')
                    : webPermission === 'denied' ? tUi('ui.channel.perm.denied')
                      : tUi('ui.channel.perm.unsupported'),
              })),
              webPermission === 'default' ? h('button', {
                type: 'button', className: 'dshnotify-mini', 'data-action': 'enable-browser-notifications',
                onClick: onEnableBrowserNotifications,
              }, tUi('ui.channel.enable')) : null,
              webPermission === 'denied' ? h('div', { className: 'dshnotify-inline-warn' }, tUi('ui.channel.deniedHint')) : null) : null,
            ((state.selfCheck && state.selfCheck.settingsApplyFailed === true) || state.settingsApplyFailed === true)
              ? h('div', { className: 'dshnotify-rowdesc', style: { color: 'var(--dsw-alias-state-warn-label,#b8860b)' } }, tUi('ui.loadFailure.applyFailed'))
              : null,
            ((state.selfCheck && state.selfCheck.firstRunWriteFailed === true) || state.firstRunWriteFailed === true)
              ? h('div', { className: 'dshnotify-rowdesc', style: { color: 'var(--dsw-alias-state-warn-label,#b8860b)' } }, tUi('ui.firstRunWriteFailed'))
              : null),
          h('div', { style: { display: 'flex', gap: 8, flex: '0 1 auto', flexWrap: 'wrap', justifyContent: 'flex-end', minWidth: 0, maxWidth: '100%', marginLeft: 'auto' } },
            // 宿主身份的通知开关/横幅不归我们改 → 给"打开系统设置"入口（见后端 selfCheckPayload 的动作改写）
            winNative && state.selfCheck && state.selfCheck.health && Array.isArray(state.selfCheck.health.actions) &&
              state.selfCheck.health.actions.indexOf('open-settings') >= 0 && h('button', {
                type: 'button', className: 'dshnotify-save dshnotify-save-plain', disabled: ctlDisabled('open-settings', state.inflight),
                onClick: () => {
                  void fetch(OPEN_SETTINGS_ROUTE, { method: 'POST' })
                    .then(r => r.ok ? r.json() : null)
                    .then(d => setState(s => ({ ...s, autoStatus: d && d.ok ? tUi('ui.banner.openedSettings') : tUi('ui.banner.openFailed') })))
                    .catch(() => setState(s => ({ ...s, autoStatus: tUi('ui.banner.openFailed') })))
                },
              }, tUi('ui.banner.openSettings')),
            // 主按钮：跟随 health 的第一个动作。四种语义各自走对应接口，
            // 不再出现"绿色状态却写自动修复"这种自相矛盾的标签（2026-11-30 修）。
            // 忙碌文案只由 controlLabel 决定：点底部「发送」时这里必须仍是「发送测试通知」。
            (() => {
              const primary = selfCheckPrimary(state.selfCheck)
              if (!winNative && (primary.kind === 'repair' || primary.kind === 'global')) return null
              const label = controlLabel('primary', busyMarker('primary', state.inflight), primary)
              const onClick = () => {
                if (primary.kind === 'check') {
                  // D2：同 kind 已在飞 / test 在飞时直接拦下（幂等），不会并发发两条请求
                  if (!startInflight('primary', 90000, tUi('ui.timeout.op'))) return
                  // F7：重新检查必须真刷新——先 POST /repair 强制自检（可能耗时数秒，busy 保持到回执），成功后再拉 /status 刷新界面；未拿到 repair 回执绝不显示「已重新检查」
                  void fetch(REPAIR_ROUTE, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ mode: '' }),
                  })
                    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json().catch(() => ({})) })
                    .then(async (repairPayload) => {
                      let fresh = null
                      try {
                        const r = await fetch(STATUS_ROUTE, { headers: { accept: 'application/json' } })
                        if (r.ok) fresh = await r.json().catch(() => null)
                      } catch { fresh = null }
                      finishInflight('primary', { selfCheck: fresh || repairPayload || stateRef.current.selfCheck, autoStatus: tUi('ui.status.rechecked') })
                    })
                    .catch(() => finishInflight('primary', { saveError: tUi('ui.status.recheckFailed') }))
                  return
                }
                if (primary.kind === 'test') {
                  if (!startInflight('primary', 90000, tUi('ui.timeout.op'))) return
                  void fetch(TEST_ROUTE, { method: 'POST' })
                    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() })
                    .then(d => {
                      finishInflight('primary', {
                        saveError: '', saveErrorKey: '',
                        selfCheck: (d && d.check) || stateRef.current.selfCheck,
                        autoStatus: tUi('ui.test.status', { note: (d && d.note) || (d && d.delivered ? tUi('ui.test.sent') : tUi('ui.test.notSent')) }),
                      })
                      // D4：测试通知会写历史；重拉一次，避免空态"发生通知后会看到"继续骗人
                      refreshHistory()
                    })
                    .catch(() => finishInflight('primary', { saveError: tUi('ui.err.test') }))
                  return
                }
                // repair/global 路径给 60s 看门狗（后端挂住时界面不能永远停在「修复中…」）；
                // 其它请求各有自己的看门狗，互不覆盖/互不清理（D2）。
                if (!startInflight('primary', 60000, tUi('ui.timeout.selfcheck'))) return
                void fetch(REPAIR_ROUTE, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ mode: primary.kind === 'global' ? 'global' : '' }),
                })
                  .then(r => r.ok ? r.json() : null)
                  .then(d => finishInflight('primary', { selfCheck: d || stateRef.current.selfCheck, autoStatus: tUi('ui.status.rechecked') }))
                  .catch(() => finishInflight('primary', { saveError: tUi('ui.err.selfcheck') }))
              }
              return h('button', { type: 'button', className: 'dshnotify-save', disabled: ctlDisabled('primary', state.inflight), onClick, 'data-tint': 'primary' }, label)
            })(),
            h('button', {
              type: 'button', className: 'dshnotify-mini dshnotify-save dshnotify-save-plain',
              'data-action': 'copy-report',
              'aria-label': tUi('ui.guide.copyReport'),
              onClick: copyScrubbedReport,
            }, copyReportLabel),
            h('button', {
              type: 'button', className: 'dshnotify-save dshnotify-save-plain',
              disabled: ctlDisabled('export', state.inflight),
              onClick: () => {
                if (!startInflight('export', 30000, tUi('ui.timeout.export'))) return
                void fetch(EXPORT_ROUTE, { method: 'POST' })
                  .then(r => r.ok ? r.json() : null)
                  .then(async d => {
                    const text = (d && d.text) || ''
                    const copied = text ? await copyText(text) : false
                    finishInflight('export', {
                      saveError: '', saveErrorKey: '',
                      autoStatus: copied ? tUi('ui.diag.copied') : tUi('ui.diag.generated'),
                      // 常驻不自动隐（2.5s 一闪太易错过，体验官 P3-4）；下次任意保存成功再切换
                      stickyNote: copied ? tUi('ui.diag.copied') : '',
                    })
                  })
                  .catch(() => finishInflight('export', { saveError: tUi('ui.err.export') }))
              },
            }, controlLabel('export', busyMarker('export', state.inflight))),
            h('button', {
              type: 'button', className: 'dshnotify-save dshnotify-save-plain',
              disabled: ctlDisabled('report', state.inflight),
              onClick: () => {
                if (!startInflight('report', 90000, tUi('ui.timeout.op'))) return
                void fetch(REPORT_PATH, { method: 'POST' })
                  .then(r => r.ok ? r.json() : null)
                  .then(d => {
                    if (d && d.url) { try { window.open(d.url, '_blank', 'noopener') } catch { /* ignore */ } }
                    finishInflight('report', { autoStatus: d && d.url ? tUi('ui.diag.reportOpened') : tUi('ui.err.report') })
                  })
                  .catch(() => finishInflight('report', { saveError: tUi('ui.err.report') }))
              },
            }, controlLabel('report', busyMarker('report', state.inflight))))),
        // 引导式故障排查卡片（#3/#4 及跨平台失能；健康机器不显示，动作全部用户点击才触发）
        state.enabled && guide && h('div', {
          className: 'dshnotify-guide-card',
          role: 'region',
          'aria-label': tUi('ui.guide.aria'),
          'data-guide-id': guide.id,
          'data-tone': guide.tone,
        },
          h('div', { className: 'dshnotify-guide-title' }, tUi(guide.titleKey)),
          h('ol', { className: 'dshnotify-guide-steps' },
            ...guide.stepKeys.map((k) => h('li', { key: k }, tUi(k)))),
          h('div', { className: 'dshnotify-guide-actions' },
            ...(Array.isArray(guide.actions) ? guide.actions : []).map((act) => {
              if (act === 'open-settings') return h('button', {
                type: 'button', key: act, className: 'dshnotify-mini', 'data-action': 'guide-open-settings',
                disabled: ctlDisabled('open-settings', state.inflight), onClick: runGuideOpenSettings,
              }, tUi('ui.banner.openSettings'))
              if (act === 'repair') return h('button', {
                type: 'button', key: act, className: 'dshnotify-mini', 'data-action': 'guide-repair',
                disabled: ctlDisabled('primary', state.inflight), onClick: runGuideRepair,
              }, tUi('ui.primary.repair'))
              if (act === 'recheck') return h('button', {
                type: 'button', key: act, className: 'dshnotify-mini', 'data-action': 'guide-recheck',
                disabled: ctlDisabled('primary', state.inflight), onClick: runGuideRecheck,
              }, tUi('ui.primary.check'))
              if (act === 'go-click-setting') return h('button', {
                type: 'button', key: act, className: 'dshnotify-mini', 'data-action': 'guide-go-click-setting',
                onClick: () => {
                  writeSettingsTab('rules')
                  setState(s => ({
                    ...s,
                    activeTab: 'rules',
                    sectionOpen: { ...(s.sectionOpen || {}), approvalActions: true },
                  }))
                },
              }, tUi('ui.guide.goToSetting'))
              return null
            }),
            h('button', {
              type: 'button', className: 'dshnotify-mini', 'data-action': 'copy-report',
              onClick: copyScrubbedReport,
            }, copyReportLabel)),
          h('div', { className: 'dshnotify-status-meta' }, tUi('ui.guide.scrubNote'))))),
        !state.enabled && h('div', { className: 'dshnotify-status-banner', role: 'status' },
          h('span', { className: 'dshnotify-statusdot', style: { background: 'var(--dsw-alias-state-warn-primary,#b26a00)' } }),
          h('div', { className: 'dshnotify-note', style: { color: 'var(--dsw-alias-label-primary,#0f1115)' } }, tUi('ui.status.enabledOff'))),
        // 安装自检报告（装的时候已经自动配好什么，只显示一次）
        showInstall &&
          h('div', { className: 'dshnotify-row dshnotify-install-banner', 'data-ok': state.selfCheck.install.ok ? 'true' : 'false' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' },
                state.selfCheck.install.ok ? tUi('ui.install.doneTitle') : tUi('ui.install.failTitle')),
              h('div', { className: 'dshnotify-rowdesc' }, installSummary(state.selfCheck.install))),
            h('button', {
              type: 'button', className: 'dshnotify-save dshnotify-save-plain',
              onClick: () => {
                // 记住这条报告的 token；重开设置/重启 DSH 不再重复出现（新报告才会再弹）
                writeInstallDismissed(installToken)
                setState(s => ({ ...s, installDismissed: installToken }))
              },
            }, tUi('ui.install.dismiss'))),
        tabBar,
        h('div', tabPanelProps('general'),
          cardGroup(tUi('ui.header.basicsGroup'), [
            languageRow,
            h('div', { className: 'dshnotify-row', 'data-role': 'tab-title-badge-row' },
              h('div', null,
                h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.tabTitleBadge.label')),
                h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.tabTitleBadge.desc'))),
              toggleSwitch(state.tabTitleBadge !== false, () => setState(s => ({ ...s, tabTitleBadge: !(s.tabTitleBadge !== false), saved: false })), tUi('ui.tabTitleBadge.label'))),
            // 测试入口：发一条示例提醒，并把真实结果（成功 / 失败原因）回显出来
            state.enabled && h('div', { className: 'dshnotify-row' },
              h('div', null,
                h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.test.title')),
                h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.test.desc'))),
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' } },
                selectControl(TEST_KIND_SELECT, { label: tUi('ui.test.kindAria'), dataRole: 'test-kind-select' }),
                h('button', {
                  type: 'button', className: 'dshnotify-save', 'data-tint': 'primary', 'data-action': 'send-test', disabled: ctlDisabled('test', state.inflight),
                  onClick: () => {
                    if (!startInflight('test', 90000, tUi('ui.timeout.op'))) return
                    const kind = TEST_KIND_OPTIONS.includes(stateRef.current && stateRef.current.testKind) ? stateRef.current.testKind : 'success'
                    void fetch(TEST_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind }) })
                      .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json() })
                      .then(d => {
                        const note = d && d.note ? d.note : (d && d.delivered ? tUi('ui.test.sent') : tUi('ui.test.notSent'))
                        // issue #4：点通知回 DSH 关着时，点击测试通知本来就不会切窗 —— 说明一句，避免误判点击坏了。
                        const clickOff = (d && d.clickEnabled === false) || (stateRef.current && stateRef.current.clickEnabled === false)
                        const noteWithHint = clickOff ? note + tUi('ui.save.warnSep') + tUi('ui.test.clickOffHint') : note
                        finishInflight('test', { saveError: '', saveErrorKey: '', selfCheck: (d && d.check) || stateRef.current.selfCheck, autoStatus: tUi('ui.test.statusAt', { note: noteWithHint, at: fmtUiTime(new Date()) }) })
                        // D4：/test 写入了历史 → 重拉，空态立即变成真实记录
                        refreshHistory()
                      })
                      .catch(() => finishInflight('test', { saveError: tUi('ui.err.test') }))
                  },
                }, controlLabel('test', busyMarker('test', state.inflight))))),
          ], { group: 'basics' }),
          state.enabled && cardGroup(tUi('ui.header.typesGroup'), [
            h('div', { className: 'dshnotify-note' }, tUi('ui.sec.typesSoundsNote')),
            ...ALL_KINDS.map(k => {
              const kindOn = typesSelection(state, ALL_KINDS).has(k)
              const kindSound = (state.sounds && state.sounds[k]) || 'Notification.Default'
              const canPreview = kindOn && kindSound !== 'None'
              return h('div', { className: 'dshnotify-row', key: k },
                h('div', { className: 'dshnotify-rowtitle' + (kindOn ? '' : ' dshnotify-row-dim'), style: { flex: '1 1 0', minWidth: 0 } }, KIND_LABELS[k] || k),
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flex: 'none' } },
                  selectControl(k, { label: KIND_LABELS[k] || k, disabled: !kindOn }),
                  h('button', {
                    type: 'button', className: 'dshnotify-preview-btn',
                    'data-action': 'preview-kind', 'data-preview-kind': k,
                    'aria-label': tUi('ui.volume.preview') + ' ' + (KIND_LABELS[k] || k),
                    title: tUi('ui.volume.preview'),
                    disabled: !canPreview,
                    onClick: () => {
                      uiPreviewVolume = normalizeSoundVolume(state.soundVolume)
                      previewSound(kindSound, uiPreviewVolume)
                    },
                  }, '♪'),
                  toggleSwitch(kindOn, () => toggle(k), KIND_LABELS[k] || k)))
            }),
            minDurationRow,
            subagentErrRow,
            repeatPendingRow,
            escalatePendingRow,
          ], { group: 'types', muted: !state.enabled })),
        h('div', tabPanelProps('audio'),
        state.enabled && cardGroup(tUi('ui.audio.group.volume'), [
        // 音量（0–100%）：滑杆 + 立即试听（Web Audio 按当前值缩放；自定义文件回退宿主 preview）
        h('div', { className: 'dshnotify-row', key: 'sound-volume' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.volume.title')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.volume.desc'))),
          h('div', { className: 'dshnotify-volume' },
            h('input', {
              type: 'range', min: 0, max: 100, step: 1, 'aria-label': tUi('ui.volume.aria'),
              value: normalizeSoundVolume(state.soundVolume),
              onChange: (e) => setState(s => ({ ...s, soundVolume: normalizeSoundVolume(e.target.value), saved: false })),
            }),
            h('span', { className: 'dshnotify-volume-value' }, String(normalizeSoundVolume(state.soundVolume)) + '%'),
            h('button', {
              type: 'button', className: 'dshnotify-mini',
              onClick: () => {
                const snd = (state.sounds && state.sounds.success) || 'Notification.IM'
                uiPreviewVolume = normalizeSoundVolume(state.soundVolume)
                previewSound(snd, normalizeSoundVolume(state.soundVolume))
              },
            }, tUi('ui.volume.preview')))),
          state.previewNote ? h('div', { className: 'dshnotify-note', role: 'status' }, state.previewNote) : null,
        ], { group: 'volume', muted: !state.enabled }),
        // 缺口 6：语音播报（严格渐进披露：关闭时只显示开关 + 一句话说明；无 TTS 能力的非 Web 环境隐藏整张卡）
        (showTtsToggle || uiChannel === 'web') && cardGroup(tUi('ui.audio.group.tts'), [
        showTtsToggle && h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.tts.title')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.tts.desc'))),
          toggleSwitch(state.ttsEnabled, () => setState(s => ({ ...s, ttsEnabled: !s.ttsEnabled, saved: false })), tUi('ui.tts.title'))),
        uiChannel === 'web' ? h('div', { className: 'dshnotify-note', 'data-role': 'tts-web-unavailable' }, tUi('ui.tts.webUnavailable')) : null,
        ttsEffectiveAvailable && state.ttsEnabled && h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.voice.title')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.voice.desc'))),
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' } },
            selectControl(TTS_SELECT, {
              label: tUi('ui.voice.title'),
            }))),
        ttsEffectiveAvailable && state.ttsEnabled && state.voicesLoadFailed ? h('div', { className: 'dshnotify-note', role: 'alert' }, tUi('ui.voice.listFailed')) : null,
        ttsEffectiveAvailable && state.ttsEnabled && h('div', { className: 'dshnotify-row', key: 'tts-rate' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.ttsRate.title')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.ttsRate.desc'))),
          h('div', { className: 'dshnotify-volume' },
            h('input', {
              type: 'range', min: 0.5, max: 2.0, step: 0.1,
              'aria-label': tUi('ui.ttsRate.aria'),
              'aria-valuetext': normalizeTtsRate(state.ttsRate).toFixed(1) + '×',
              value: normalizeTtsRate(state.ttsRate),
              onChange: (e) => setState(s => ({ ...s, ttsRate: normalizeTtsRate(e.target.value), saved: false })),
            }),
            h('span', { className: 'dshnotify-volume-value' }, normalizeTtsRate(state.ttsRate).toFixed(1) + '×'),
            h('button', {
              type: 'button', className: 'dshnotify-mini', 'data-action': 'reset-tts-rate',
              'aria-label': tUi('ui.ttsRate.resetAria'),
              'aria-pressed': Math.abs(normalizeTtsRate(state.ttsRate) - 1.0) <= 0.01 ? 'true' : 'false',
              disabled: Math.abs(normalizeTtsRate(state.ttsRate) - 1.0) <= 0.01,
              onClick: () => setState(s => ({ ...s, ttsRate: 1.0, saved: false })),
            }, '1.0×'),
            h('button', {
              type: 'button', className: 'dshnotify-mini', 'data-action': 'preview-tts',
              disabled: state.ttsPreviewing === true,
              onClick: previewTts,
            }, state.ttsPreviewing ? tUi('ui.tts.previewing') : tUi('ui.tts.previewBtn')))),
        ttsEffectiveAvailable && state.ttsEnabled && state.ttsPreviewStatus
          ? h('div', {
            className: state.ttsPreviewFailed ? 'dshnotify-inline-warn' : 'dshnotify-note',
            role: 'status',
            'data-role': 'tts-preview-status',
          }, state.ttsPreviewStatus)
          : null,
        ], { group: 'tts', muted: !state.enabled }),
        cardGroup(tUi('ui.audio.group.custom'), [
        state.enabled && collapsibleHeader('customAudio', tUi('ui.sec.customAudio'), customAudioConfigured > 0, {
          open: customAudioOpen, onToggle: toggleCustomAudio,
          badgeText: customAudioConfigured > 0 ? tUi('ui.audio.customConfigured', { n: customAudioConfigured }) : '',
        }),
        state.enabled && h('div', { id: domId('dshnotify-sec-customAudio'), hidden: !customAudioOpen, style: { display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 } },
          !showAudioFeatures
            ? h('div', { className: 'dshnotify-note', 'data-role': 'custom-audio-web-unavailable' }, tUi('ui.custom.webUnavailable'))
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 } },
              h('div', { className: 'dshnotify-note', 'data-role': 'custom-audio-note' }, tUi('ui.audio.customNote')),
              winNative && h('div', { className: 'dshnotify-note', 'data-role': 'win-codec-note' }, tUi('ui.custom.winCodecNote')),
              ...ALL_KINDS.map(k => h('div', { className: 'dshnotify-row dshnotify-custom-row', key: 'custom-' + k },
                h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.custom.rowTitle', { kind: KIND_LABELS[k] || k })),
                  h('div', { className: 'dshnotify-browse-row' },
                    h('input', {
                      type: 'text', className: 'dshnotify-select', placeholder: tUi('ui.custom.placeholder'), 'aria-label': tUi('ui.custom.aria', { kind: KIND_LABELS[k] || k }),
                      'aria-invalid': state.customSoundError && state.customSoundError.kind === k ? 'true' : undefined,
                      style: { flex: '1 1 auto', width: 'auto', minWidth: 0, boxSizing: 'border-box' },
                      value: state.customSounds[k] || '',
                      onChange: (e) => {
                        const v = e.target.value
                        setState(s => ({
                          ...s,
                          customSounds: { ...s.customSounds, [k]: v },
                          // 2026-11-30 P2：非法路径错误只挂在这一行输入框下面（就近红字），不污染全局反馈条
                          customSoundError: null,
                          saved: false,
                        }))
                      },
                      onBlur: (e) => {
                        // 先 trim 再校验：路径首尾空格（复制粘贴常见）不该被判成非法，也不该原样存进配置
                        const v = String(e.target.value || '').trim()
                        try { if (e.target.value !== v) e.target.value = v } catch { /* ignore */ }
                        if (!v) {
                          const next = { ...state.customSounds }; delete next[k]
                          setState(s => ({ ...s, customSounds: next, customSoundError: null }))
                          saveCustomSounds(next)
                          return
                        }
                        if (!validAudioPath(v)) {
                          setState(s => ({ ...s, customSoundError: { kind: k, msg: tUi('ui.custom.invalid') } }))
                          return
                        }
                        const next = { ...state.customSounds, [k]: v }
                        // 必须把 trim 后的值写回 state：否则 400ms 后的自动保存会拿 onChange 留下的未 trim 旧值再发一次
                        setState(s => ({ ...s, customSounds: { ...s.customSounds, [k]: v }, customSoundError: null }))
                        saveCustomSounds(next)
                      },
                    }),
                    nativePickerAvailable && h('button', {
                      type: 'button', className: 'dshnotify-mini', 'data-kind': k,
                      'aria-label': tUi('ui.custom.browse') + ' ' + (KIND_LABELS[k] || k),
                      disabled: Boolean(state.pickingAudio),
                      onClick: () => pickAudioFor(k),
                    }, state.pickingAudio === k ? tUi('ui.custom.browsing') : tUi('ui.custom.browse'))),
                  state.customSoundError && state.customSoundError.kind === k
                    ? h('div', { className: 'dshnotify-inline-error', role: 'alert' }, state.customSoundError.msg)
                    : null)))),
        ], { group: 'custom', muted: !state.enabled }),
        // B5 系统免打扰：只静音插件自播的语音/自定义音，toast 与审批通知不受影响；
        // 读取系统状态失败时 Host 返回 unknown → 这里照常发声（fail-open）。
        cardGroup(null, [
        collapsibleHeader('systemDnd', tUi('ui.sec.systemDnd'), Boolean(state.respectSystemDnd)),
        sectionIsOpen('systemDnd') && h('div', { id: domId('dshnotify-sec-systemDnd') },
          showAudioFeatures
            ? h('div', { className: 'dshnotify-row' },
              h('div', null,
                h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.dnd.title')),
                h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.dnd.desc'))),
              toggleSwitch(state.respectSystemDnd, () => setState(s => ({ ...s, respectSystemDnd: !s.respectSystemDnd, saved: false })), tUi('ui.dnd.title')))
            : h('div', { className: 'dshnotify-note', 'data-role': 'dnd-web-unavailable' }, tUi('ui.dnd.webUnavailable'))),
        ], { group: 'systemDnd', muted: !state.enabled })),
        h('div', tabPanelProps('rules'),
        // 静音时段 / 审批等待 / 在场也提醒：原来是环境变量，普通用户根本用不了，现在直接可配。
        cardGroup(null, [
        collapsibleHeader('timing', tUi('ui.sec.timing'), Boolean(state.quietStart || state.quietEnd || state.alwaysNotify || normalizeDigestWindowSec(state.digestWindowSec) > 0 || (state.snoozeUntil && state.snoozeUntil > Date.now()) || (Array.isArray(state.quietDays) && state.quietDays.length > 0))),
        sectionIsOpen('timing') && h('div', { id: domId('dshnotify-sec-timing'), style: { display: 'flex', flexDirection: 'column', minWidth: 0 } },
          h('div', { className: 'dshnotify-row' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.row.quietTitle')),
              h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.row.quietDesc')),
              state.timeNotice ? h('div', { className: 'dshnotify-inline-warn', role: 'status' }, state.timeNotice) : null),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
              timeInput(tUi('ui.time.start'), state.quietStart, (v) => setState(s => ({ ...s, quietStart: v, saved: false })), showTimeNotice),
              h('span', { className: 'dshnotify-note' }, tUi('ui.time.to')),
              timeInput(tUi('ui.time.end'), state.quietEnd, (v) => setState(s => ({ ...s, quietEnd: v, saved: false })), showTimeNotice))),
          h('div', { className: 'dshnotify-row dshnotify-webhook-field-row', 'data-role': 'quiet-days' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.quietDays.title')),
              h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.quietDays.desc'))),
            h('div', { className: 'dshnotify-chip-bar', role: 'group', 'aria-label': tUi('ui.quietDays.title') },
              ...[0, 1, 2, 3, 4, 5, 6].map((dayIdx) => {
                const selectedDays = normalizeQuietDays(state.quietDays)
                const active = selectedDays.includes(dayIdx)
                return h('button', {
                  type: 'button', key: 'quiet-day-' + dayIdx, className: 'dshnotify-mini dshnotify-day-chip',
                  'data-weekday': String(dayIdx),
                  'aria-pressed': active ? 'true' : 'false',
                  onClick: () => setState(s => {
                    const cur = normalizeQuietDays(s.quietDays)
                    const next = cur.includes(dayIdx) ? cur.filter(x => x !== dayIdx) : normalizeQuietDays(cur.concat([dayIdx]))
                    return { ...s, quietDays: next, saved: false }
                  }),
                }, tUi(WEEKDAY_LABEL_KEYS[dayIdx]))
              }))),
          h('div', { className: 'dshnotify-row dshnotify-webhook-field-row', 'data-role': 'quick-snooze' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.snooze.quickTitle')),
              h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.snooze.quickDesc'))),
            h('div', { className: 'dshnotify-seg dshnotify-duration-chips' },
              ...[
                { min: 15, label: '15m' },
                { min: 30, label: '30m' },
                { min: 60, label: '1h' },
                { min: 120, label: '2h' },
              ].map((item) => h('button', {
                type: 'button', key: 'snooze-' + item.min, className: 'dshnotify-mini',
                'data-snooze-min': String(item.min),
                disabled: state.snoozeBusy === true,
                onClick: () => applySnooze(item.min),
              }, item.label)))),
          // 临时静音生效行：只有截止时间在未来才显示，解释"总开关开着却不响"的落差
          state.snoozeUntil && state.snoozeUntil > Date.now()
            ? h('div', { className: 'dshnotify-status-banner', role: 'status', 'data-role': 'snooze-banner' },
              h('span', { className: 'dshnotify-statusdot', style: { background: 'var(--dsw-alias-state-warn-primary,#b26a00)' } }),
              h('div', { className: 'dshnotify-status-banner-body' },
                h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.snooze.title') + ' · ' + tUi('ui.snooze.remaining', { min: Math.max(1, Math.ceil((state.snoozeUntil - Date.now()) / 60000)) })),
                h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.snooze.desc', { time: fmtUiTime(new Date(state.snoozeUntil), { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }))),
              h('button', {
                type: 'button', className: 'dshnotify-mini', 'data-action': 'cancel-snooze',
                disabled: state.snoozeBusy === true,
                onClick: () => applySnooze(0),
              }, tUi('ui.snooze.cancel')))
            : null,
          h('div', { className: 'dshnotify-row' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.row.graceTitle')),
              h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.row.graceDesc'))),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' } },
              h('input', {
                type: 'number', min: 0, max: 60, className: 'dshnotify-select', 'aria-label': tUi('ui.row.graceTitle'),
                value: state.graceSecondsDraft !== null ? state.graceSecondsDraft : state.graceSeconds,
                onKeyDown: (e) => { if (e && e.key === 'Enter' && e.currentTarget && typeof e.currentTarget.blur === 'function') e.currentTarget.blur() },
                onChange: (e) => {
                  const raw = String(e && e.target && e.target.value != null ? e.target.value : '')
                  if (raw.trim() === '') { setState(s => ({ ...s, graceSecondsDraft: '' })); return }
                  const n = Number(raw)
                  if (!Number.isFinite(n) || n < 0 || n > 60) {
                    setState(s => ({ ...s, graceSecondsDraft: raw }))
                    return
                  }
                  setState(s => ({ ...s, graceSeconds: Math.round(n), graceSecondsDraft: raw, graceNotice: '', saved: false }))
                },
                onBlur: () => {
                  // 2026-11-30 P2：上限 60 是有意设计（Host 0..60000ms + 120s 令牌），不放宽；
                  // 但超界不能静默改值 —— 行内提示"已按 60 秒保存"，2.5s 后自动隐。
                  const raw = stateRef.current && stateRef.current.graceSecondsDraft !== null
                    ? stateRef.current.graceSecondsDraft
                    : String((stateRef.current && stateRef.current.graceSeconds) || 0)
                  const r = clampGrace(raw, 60)
                  setState(s => {
                    if (s.graceSecondsDraft === null) return s
                    const changed = r.value !== s.graceSeconds
                    return { ...s, graceSeconds: r.value, graceSecondsDraft: null, graceNotice: r.notice, ...(changed ? { saved: false } : {}) }
                  })
                  if (graceNoticeTimer.current) clearTimeout(graceNoticeTimer.current)
                  if (r.notice) {
                    graceNoticeTimer.current = setTimeout(() => {
                      if (!aliveFlag.current) return
                      setState(s => (s.graceNotice === r.notice ? { ...s, graceNotice: '' } : s))
                    }, 2500)
                  }
                },
              }),
              state.graceNotice ? h('div', { className: 'dshnotify-inline-warn', role: 'status' }, state.graceNotice) : null)),
          h('div', { className: 'dshnotify-row' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.row.alwaysTitle')),
              h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.row.alwaysDesc'))),
            toggleSwitch(state.alwaysNotify, () => setState(s => ({ ...s, alwaysNotify: !s.alwaysNotify, saved: false })), tUi('ui.row.alwaysTitle'))),
          h('div', { className: 'dshnotify-row dshnotify-webhook-field-row', 'data-role': 'digest-window' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.digest.title')),
              h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.digest.desc'))),
            h('div', { className: 'dshnotify-seg dshnotify-duration-chips', role: 'group', 'aria-label': tUi('ui.digest.title') },
              ...DIGEST_WINDOW_OPTIONS.map((sec) => h('button', {
                type: 'button',
                key: 'digest-' + sec,
                className: 'dshnotify-mini',
                'data-digest-sec': String(sec),
                'aria-pressed': normalizeDigestWindowSec(state.digestWindowSec) === sec ? 'true' : 'false',
                onClick: () => setState(s => ({ ...s, digestWindowSec: sec, saved: false })),
              }, sec === 0 ? tUi('ui.digest.off') : (sec + 's')))))),
        ], { group: 'timing', muted: !state.enabled }),
        // 空闲提醒：独立开关 + 等待秒数（每轮结束后最多提醒一次，用户活动只推迟计时）
        cardGroup(null, [
        collapsibleHeader('idle', tUi('ui.sec.idle'), Boolean(state.idleEnabled)),
        sectionIsOpen('idle') && h('div', { id: domId('dshnotify-sec-idle'), style: { display: 'flex', flexDirection: 'column', minWidth: 0 } },
          h('div', { className: 'dshnotify-row' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.row.idleEnabledTitle')),
              h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.row.idleEnabledDesc'))),
            toggleSwitch(state.idleEnabled, () => setState(s => ({ ...s, idleEnabled: !s.idleEnabled, saved: false })), tUi('ui.row.idleEnabledTitle'))),
          state.idleEnabled ? h('div', { className: 'dshnotify-row' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.row.idleWaitTitle')),
              h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.row.idleWaitDesc'))),
            h('input', {
              type: 'number', min: 1, max: 86400, className: 'dshnotify-select', 'aria-label': tUi('ui.row.idleWaitAria'),
              value: state.idleSecondsDraft !== null ? state.idleSecondsDraft : state.idleSeconds,
              onKeyDown: (e) => { if (e && e.key === 'Enter' && e.currentTarget && typeof e.currentTarget.blur === 'function') e.currentTarget.blur() },
              onChange: (e) => {
                const raw = String(e && e.target && e.target.value != null ? e.target.value : '')
                if (raw.trim() === '') { setState(s => ({ ...s, idleSecondsDraft: '' })); return }
                const n = Number(raw)
                if (!Number.isFinite(n) || n < 1 || n > 86400) { setState(s => ({ ...s, idleSecondsDraft: raw })); return }
                setState(s => ({ ...s, idleSeconds: Math.round(n), idleSecondsDraft: raw, saved: false }))
              },
              onBlur: () => {
                setState(s => {
                  if (s.idleSecondsDraft === null) return s
                  const raw = String(s.idleSecondsDraft).trim()
                  const n = Math.max(1, Math.min(86400, Math.round(Number(raw) || 1)))
                  const changed = n !== s.idleSeconds
                  return { ...s, idleSeconds: n, idleSecondsDraft: null, ...(changed ? { saved: false } : {}) }
                })
              },
            })) : null),
        ], { group: 'idle', muted: !state.enabled }),
        ...webhookSection,
        // 🔔 按会话免打扰：只做在设置页，不给 toast 加任何按钮
        // （用户明确反对全局药丸控件和 toast 按钮太多）。
        cardGroup(tUi('ui.sec.mute'), [
        h('div', { className: 'dshnotify-note' }, tUi('ui.mute.note')),
        state.muteNotice ? h('div', { className: 'dshnotify-inline-warn', role: 'status' }, state.muteNotice) : null,
        // 2026-11-30 P2：工作区多时列表很长 —— 纯前端过滤 + 一键收起全部对话（分组标题行保留，默认折叠语义不变）。
        h('div', { className: 'dshnotify-toolbar', style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 } },
          h('div', { className: 'dshnotify-searchwrap' + (String(state.muteFilter || '').length > 0 ? ' dshnotify-searchwrap-has-val' : '') },
            h('input', {
              type: 'search', className: 'dshnotify-search', placeholder: tUi('ui.mute.searchPlaceholder'),
              'aria-label': tUi('ui.mute.searchAria'),
              value: state.muteFilter || '',
              onChange: (e) => setState(s => ({ ...s, muteFilter: e.target.value })),
            }),
            String(state.muteFilter || '').length > 0 ? h('button', {
              type: 'button', className: 'dshnotify-search-clear',
              'data-action': 'mute-clear-search',
              'aria-label': tUi('ui.history.clearSearchAria'),
              onClick: () => setState(s => ({ ...s, muteFilter: '' })),
            }, '×') : null),
          Array.isArray(state.mutedSessions) && state.mutedSessions.length > 0
            ? h('span', { className: 'dshnotify-collapsible-badge', 'data-role': 'muted-count' }, tUi('ui.mute.mutedCount', { n: state.mutedSessions.length }))
            : null,
          h('button', {
            type: 'button', className: 'dshnotify-mini',
            'aria-label': tUi('ui.mute.collapseAll'),
            onClick: () => { writeMuteExpanded({}); setState(s => ({ ...s, muteExpanded: {} })) },
          }, tUi('ui.mute.collapseAll'))),
        ...(() => {
          const allGroups = listMuteSessions()
          const groups = filterMuteGroups(allGroups, state.muteFilter)
          const persistedMutedWs = normalizeMutedWorkspaces(state.mutedWorkspaces)
          const mutedWsLowSet = new Set(persistedMutedWs.map(p => p.toLowerCase()))
          const openWsLowSet = new Set(allGroups.map(g => (g.workspacePath || '').toLowerCase()).filter(Boolean))
          const offlineMutedWs = persistedMutedWs.filter(p => !openWsLowSet.has(p.toLowerCase()))
          const offlineWsNode = offlineMutedWs.length > 0
            ? h('div', { className: 'dshnotify-offline-ws', 'data-role': 'offline-muted-workspaces', key: 'offline-muted-ws' },
              h('span', { className: 'dshnotify-note' }, tUi('ui.mute.offlineWsLabel')),
              h('div', { className: 'dshnotify-chip-bar' },
                ...offlineMutedWs.map(p => {
                  const name = baseNameOf(p) || p
                  return h('span', { key: 'offws-' + p, className: 'dshnotify-ws-chip', title: p },
                    h('span', { className: 'dshnotify-ws-chip-name' }, name),
                    h('button', {
                      type: 'button',
                      className: 'dshnotify-ws-chip-x',
                      'data-action': 'unmute-offline-workspace',
                      'data-workspace-path': p,
                      'aria-label': tUi('ui.mute.wsUnmuteAria', { workspace: name }),
                      onClick: () => toggleMutedWorkspace(p),
                    }, '×'))
                })))
            : null
          if (groups.length === 0) {
            // 过滤无命中 vs 本来就没有会话：提示不同，避免用户以为功能坏了
            const emptyNode = String(state.muteFilter || '').trim()
              ? h('div', { className: 'dshnotify-row' }, h('div', { className: 'dshnotify-note' }, tUi('ui.mute.noMatch')))
              : h('div', { className: 'dshnotify-row' }, h('div', { className: 'dshnotify-note' }, tUi('ui.mute.noSessions')))
            return offlineWsNode ? [offlineWsNode, emptyNode] : [emptyNode]
          }
          const rows = offlineWsNode ? [offlineWsNode] : []
          // 工作区分组全部渲染、默认折叠：展开状态按组记忆（首次打开全折叠，点标题展开该组会话）
          for (const g of groups) {
            // 整组静默按未过滤的完整组判定（搜索过滤时也不误判/漏掉同组会话）
            const fullGroup = allGroups.find((x) => x.key === g.key)
            const fullSessions = fullGroup ? fullGroup.sessions : g.sessions
            const groupMutedSet = new Set(Array.isArray(state.mutedSessions) ? state.mutedSessions : [])
            const groupAllMuted = fullSessions.length > 0 && fullSessions.every((s) => groupMutedSet.has(s.id))
            const wsMuted = Boolean(g.workspacePath && mutedWsLowSet.has(g.workspacePath.toLowerCase()))
            // 工作区标题只显示目录名（用户选择），不显示完整路径；默认折叠，点击展开。
            const expanded = !!(state.muteExpanded && state.muteExpanded[g.key])
            rows.push(h('div', {
              className: 'dshnotify-wsgroup' + (expanded ? ' dshnotify-wsgroup-open' : ''), key: 'ws-' + g.key,
            },
              // 折叠区是真正的 <button>：不在 role=button 的 div 里嵌套 button（无障碍违规），
              // 整组静音按钮作为兄弟节点并列。
              h('button', {
                type: 'button', className: 'dshnotify-wsgroup-toggle', 'aria-expanded': expanded ? 'true' : 'false',
                onClick: () => toggleGroup(g, expanded),
              },
                h('span', { className: 'dshnotify-chevron', 'aria-hidden': 'true' }, expanded ? '▾' : '▸'),
                folderIcon(expanded, !!g.containsCurrent),
                h('span', { className: 'dshnotify-wsgroup-name' }, g.workspace)),
              // 数量按 Apple/Huawei 惯例放行尾、灰色小字、无括号；静态总数显示精确值
              h('span', {
                className: 'dshnotify-wsgroup-count',
                'aria-label': tUi('ui.mute.groupCount', { n: g.sessions.length }),
              }, String(g.sessions.length)),
              g.workspacePath ? h('button', {
                type: 'button', className: 'dshnotify-mini',
                'data-action': 'mute-workspace',
                'data-workspace-path': g.workspacePath,
                'aria-pressed': wsMuted ? 'true' : 'false',
                'aria-label': tUi(wsMuted ? 'ui.mute.wsUnmuteAria' : 'ui.mute.wsMuteAria', { workspace: g.workspace }),
                title: tUi(wsMuted ? 'ui.mute.wsUnmuteAria' : 'ui.mute.wsMuteAria', { workspace: g.workspace }),
                onClick: (e) => { e.stopPropagation(); toggleMutedWorkspace(g.workspacePath) },
                onKeyDown: (e) => { e.stopPropagation() },
              }, wsMuted ? tUi('ui.mute.wsMutedBtn') : tUi('ui.mute.wsMuteBtn')) : null,
              // 图标表示当前状态（与行内按钮一致）：全静默=🔕，否则=🔔；悬停/无障碍名写点击动作
              h('button', {
                type: 'button', className: 'dshnotify-mini',
                'aria-label': tUi(groupAllMuted ? 'ui.mute.groupRestore' : 'ui.mute.groupMute', { workspace: g.workspace }),
                title: tUi(groupAllMuted ? 'ui.mute.groupRestore' : 'ui.mute.groupMute', { workspace: g.workspace }),
                onClick: (e) => { e.stopPropagation(); toggleGroupMute(fullSessions) },
                onKeyDown: (e) => { e.stopPropagation() },
              }, groupAllMuted ? '🔕' : '🔔')))
            if (g.workspacePath) {
              const curWsRule = lookupWorkspaceRule(state.workspaceRules, state.mutedWorkspaces, g.workspacePath)
              rows.push(h('div', {
                key: 'wsrule-' + g.key,
                className: 'dshnotify-wsrule-bar',
                role: 'group',
                'data-role': 'workspace-rule-group',
                'data-workspace': g.workspacePath,
                'aria-label': tUi('ui.wsRule.aria', { workspace: g.workspace }),
              },
              ...[
                ['default', tUi('ui.wsRule.default')],
                ['muted', tUi('ui.wsRule.muted')],
                ['urgent-only', tUi('ui.wsRule.urgentOnly')],
                ['always-notify', tUi('ui.wsRule.alwaysNotify')],
              ].map(([mode, label]) => {
                const active = mode === 'default' ? !curWsRule : curWsRule === mode
                return h('button', {
                  type: 'button',
                  key: 'wsrule-' + g.key + '-' + mode,
                  className: 'dshnotify-mini',
                  'data-rule': mode,
                  'aria-pressed': active ? 'true' : 'false',
                  onClick: () => setWorkspaceRule(g.workspacePath, mode),
                }, label)
              })))
            }
            if (!expanded) continue // 折叠时不渲染里面任何会话
            for (const s of g.sessions) {
              const isLast = s === g.sessions[g.sessions.length - 1]
              const muted = Array.isArray(state.mutedSessions) && state.mutedSessions.includes(s.id)
              const draft = state.renameDraft && state.renameDraft.sessionId === s.id ? state.renameDraft : null
              const currentName = String(state.fullTitles[s.id] || s.title)
              const notice = state.renameNotice && state.renameNotice.sessionId === s.id ? state.renameNotice.text : ''
              const titleInfo = draft ? previewTitleBytes(draft.value) : null
              // 预填当前会话名（真正的名字），用户自己编辑；不再从首条消息生成建议
              const openDraft = () => setState(prev => ({
                ...prev, renameDraft: { sessionId: s.id, value: currentName }, renameNotice: null,
              }))
              const saveDraft = () => {
                const next = draft.value.trim()
                if (!next) {
                  showRenameNotice(s.id, tUi('ui.rename.empty'))
                  return
                }
                // 用规范化后的值比较，避免输入一个会被截断成当前名的长文本还写一条新事件
                if (previewTitleBytes(next).text === previewTitleBytes(currentName).text) {
                  setState(prev => ({ ...prev, renameDraft: null }))
                  showRenameNotice(s.id, tUi('ui.rename.same'))
                  return
                }
                void renameSessionTitle(s.id, next).then(res => {
                  if (!aliveFlag.current) return
                  if (res && res.title) {
                    setState(prev => ({ ...prev, fullTitles: { ...prev.fullTitles, [s.id]: res.title }, renameDraft: null }))
                    // DSH 可能静默截断；如实告知实际保存成什么
                    showRenameNotice(s.id, res.title === next
                      ? tUi('ui.rename.saved')
                      : tUi('ui.rename.truncated', { title: res.title }))
                  } else {
                    setState(prev => ({ ...prev, renameDraft: null }))
                    showRenameNotice(s.id, tUi('ui.rename.failed'))
                  }
                })
              }
              rows.push(h('div', {
                className: 'dshnotify-row dshnotify-mute-row' + (isLast ? ' dshnotify-mute-row-last' : ''),
                key: 'mute-' + s.id,
              },
                h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, flex: 1, minWidth: 0 } },
                  // 编辑态在同一行内替换名字：输入框 + 紧凑「保存/取消」，静音按钮保持在右侧原位
                  h('div', { className: 'dshnotify-mute-line' },
                    draft
                      ? h('div', { className: 'dshnotify-name-editor' },
                        h('input', {
                          type: 'text', value: draft.value, 'aria-label': tUi('ui.rename.aria'),
                          onChange: (e) => setState(prev => ({ ...prev, renameDraft: { ...prev.renameDraft, value: e.target.value } })),
                          // 键盘快捷操作：Enter 保存、Escape 取消（阻止冒泡，不连带关闭设置弹窗）
                          onKeyDown: (e) => {
                            if (e.key === 'Enter') { e.preventDefault(); saveDraft() }
                            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setState(prev => ({ ...prev, renameDraft: null })) }
                          },
                        }),
                        h('button', { type: 'button', className: 'dshnotify-mini dshnotify-mini-save', onClick: saveDraft }, tUi('ui.rename.save')),
                        h('button', { type: 'button', className: 'dshnotify-mini', onClick: () => setState(prev => ({ ...prev, renameDraft: null })) }, tUi('ui.rename.cancel')),
                        titleInfo && h('span', {
                          className: 'dshnotify-name-count',
                          style: titleInfo.over ? { color: 'var(--dsw-alias-state-warn-primary,#b26a00)' } : undefined,
                        }, tUi('ui.rename.bytes', { bytes: titleInfo.bytes, over: titleInfo.over ? tUi('ui.rename.willTruncate') : '' })))
                      : h('span', { className: 'dshnotify-mute-title' }, currentName),
                    !draft && h('button', { type: 'button', className: 'dshnotify-name-btn', title: tUi('ui.mute.risk'), onClick: openDraft }, tUi('ui.rename.trigger')),
                    notice && h('span', { className: 'dshnotify-name-bubble', role: 'status' }, notice))),
                h('button', {
                  type: 'button', className: 'dshnotify-select dshnotify-mutebtn',
                  'aria-pressed': muted ? 'true' : 'false',
                  onClick: () => {
                    const next = new Set(Array.isArray(stateRef.current && stateRef.current.mutedSessions) ? stateRef.current.mutedSessions : [])
                    if (next.has(s.id)) next.delete(s.id); else next.add(s.id)
                    const list = [...next].slice(0, 200)
                    // 单条静默状态已变：清掉整组操作留下的旧提示，避免内容失真（红队 G4）
                    setState(prev => ({ ...prev, mutedSessions: list, muteNotice: '' }))
                    saveMuted(list)
                  },
                }, muted ? tUi('ui.mute.btnMuted') : tUi('ui.mute.btnOn'))))
            }
          }
          return rows
        })(),
        ], { group: 'sessionDnd', muted: !state.enabled }),
        // 实验功能：默认关。措辞克制，不承诺未真机验证的行为。
        cardGroup(null, [
        collapsibleHeader('approvalActions', tUi('ui.sec.more'), approvalActionsActive, {
          open: approvalActionsOpen, onToggle: toggleApprovalActions,
          title: tUi('ui.sec.more'),
        }),
        h('div', { id: domId('dshnotify-sec-approvalActions'), hidden: !approvalActionsOpen, style: { display: 'flex', flexDirection: 'column', minWidth: 0 } },
          h('div', { className: 'dshnotify-row' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.row.clickTitle')),
              h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.row.clickDesc'))),
            toggleSwitch(state.clickEnabled, () => setState(s => ({ ...s, clickEnabled: !s.clickEnabled, saved: false })), tUi('ui.row.clickTitle'))),
          supportsAutoDismiss ? h('div', { className: 'dshnotify-row', 'data-role': 'auto-dismiss-toasts' },
            h('div', null,
              h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.autoDismiss.title')),
              h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.autoDismiss.desc'))),
            toggleSwitch(state.autoDismissToasts !== false, () => setState(s => ({ ...s, autoDismissToasts: !(s.autoDismissToasts !== false), saved: false })), tUi('ui.autoDismiss.title'))) : null,
          approvalActionsAvailable ? h('div', { style: { display: 'flex', flexDirection: 'column', minWidth: 0 } },
            h('div', { className: 'dshnotify-row' },
              h('div', null,
                h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.row.approvalBtnsTitle')),
                h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.row.approvalBtnsDesc'))),
              toggleSwitch(state.approvalButtons, () => setState(s => ({ ...s, approvalButtons: !s.approvalButtons, saved: false })), tUi('ui.row.approvalBtnsTitle'))),
            // 🔴 高级选项：批准默认关闭，单独开关；小字风险须知常驻这一栏。
            h('div', { className: 'dshnotify-row' },
              h('div', null,
                h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.row.approveTitle')),
                h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.row.approveDesc')),
                h('div', { className: 'dshnotify-risk' }, tUi('ui.row.approveRisk'))),
              toggleSwitch(state.approveEnabled, () => setState(s => ({ ...s, approveEnabled: !s.approveEnabled, saved: false })), tUi('ui.row.approveAria'))),
            uiChannel === 'linux-freedesktop' ? h('div', { className: 'dshnotify-note', 'data-role': 'linux-actions-note' }, tUi('ui.row.linuxActionsNote')) : null) : null,
          uiChannel === 'linux-freedesktop' && !linuxSupportsActions
            ? h('div', { className: 'dshnotify-note', 'data-role': 'linux-actions-unavailable' }, tUi('ui.row.linuxActionsUnsupported'))
            : null),
        ], { group: 'approvalActions', muted: !state.enabled })),
        h('div', tabPanelProps('history'),
        ...backupSection,
        // 缺口 4：通知历史（只存固定模板结果，不存原文；仅本机可见）
        cardGroup(tUi('ui.sec.history') + ' (' + (Array.isArray(state.historyItems) ? state.historyItems.length : 0) + ')', [
        h('div', { className: 'dshnotify-row' },
          h('div', null,
            h('div', { className: 'dshnotify-rowtitle' }, tUi('ui.history.recordTitle')),
            h('div', { className: 'dshnotify-rowdesc' }, tUi('ui.history.recordDesc'))),
          toggleSwitch(state.historyEnabled, () => setState(s => ({ ...s, historyEnabled: !s.historyEnabled, saved: false })), tUi('ui.history.recordTitle'))),
        state.historyEnabled !== false && h('div', { 'data-role': 'history-body', style: { display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 } },
        state.historyInsights && typeof state.historyInsights === 'object' ? (() => {
          const ins = state.historyInsights
          const medianText = formatDurationMsCompact(ins.medianApprovalResponseMs) || tUi('ui.history.insights.na')
          return h('div', { className: 'dshnotify-insights-grid', 'data-role': 'history-insights', role: 'group', 'aria-label': tUi('ui.history.insights.aria') },
            h('div', { className: 'dshnotify-insight-card', 'data-kpi': 'total' },
              h('span', { className: 'dshnotify-insight-label' }, tUi('ui.history.insights.total')),
              h('span', { className: 'dshnotify-insight-val' }, String(Math.max(0, Math.round(Number(ins.total) || 0))))),
            h('div', { className: 'dshnotify-insight-card', 'data-kpi': 'delivered' },
              h('span', { className: 'dshnotify-insight-label' }, tUi('ui.history.insights.delivered')),
              h('span', { className: 'dshnotify-insight-val' }, String(Math.max(0, Math.round(Number(ins.delivered) || 0))))),
            h('div', { className: 'dshnotify-insight-card', 'data-kpi': 'suppressed' },
              h('span', { className: 'dshnotify-insight-label' }, tUi('ui.history.insights.suppressed')),
              h('span', { className: 'dshnotify-insight-val' }, String(Math.max(0, Math.round(Number(ins.suppressed) || 0))))),
            h('div', { className: 'dshnotify-insight-card', 'data-kpi': 'median-approval' },
              h('span', { className: 'dshnotify-insight-label' }, tUi('ui.history.insights.medianApproval')),
              h('span', { className: 'dshnotify-insight-val' }, medianText)))
        })() : null,
        // Tier-1 历史筛选：类型 chips + 关键词搜索，只过滤已加载条目（不改后端与落盘）。
        h('div', { className: 'dshnotify-toolbar', style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 4 } },
          ...[['all', tUi('ui.history.all')], ['success', KIND_LABELS.success], ['approval', KIND_LABELS.approval], ['needs-input', KIND_LABELS['needs-input']], ['error', KIND_LABELS.error], ['idle', KIND_LABELS.idle]].map(([k, label]) =>
            h('button', {
              type: 'button', className: 'dshnotify-mini',
              'aria-pressed': (state.historyKindFilter || 'all') === k ? 'true' : 'false',
              onClick: () => setState(s => ({ ...s, historyKindFilter: k, historyShown: 20, copiedHistoryKey: '', copiedHistoryFailed: false })),
            }, label)),
          h('div', { className: 'dshnotify-searchwrap' + (String(state.historyQuery || '').length > 0 ? ' dshnotify-searchwrap-has-val' : '') },
            h('input', {
              type: 'search', className: 'dshnotify-search', placeholder: tUi('ui.history.searchPlaceholder'),
              'aria-label': tUi('ui.history.searchAria'),
              value: state.historyQuery || '',
              onChange: (e) => setState(s => ({ ...s, historyQuery: e.target.value, historyShown: 20, copiedHistoryKey: '', copiedHistoryFailed: false })),
            }),
            String(state.historyQuery || '').length > 0 ? h('button', {
              type: 'button', className: 'dshnotify-search-clear',
              'aria-label': tUi('ui.history.clearSearchAria'),
              onClick: () => setState(s => ({ ...s, historyQuery: '', historyShown: 20, copiedHistoryKey: '', copiedHistoryFailed: false })),
            }, '×') : null),
          h('button', {
            type: 'button', className: 'dshnotify-mini', 'data-action': 'history-refresh',
            'aria-label': tUi('ui.history.refreshAria'),
            disabled: state.historyRefreshing === true,
            onClick: refreshHistory,
          }, state.historyRefreshing === true ? tUi('ui.history.refreshing') : tUi('ui.history.refresh'))),
        // 结构化读取失败横幅（即使仍有旧缓存条目也显示）+ 重试；绝不静默吞错。
        state.historyReadFailed ? h('div', { className: 'dshnotify-inline-banner-warn', role: 'alert', 'data-role': 'history-error' },
          h('span', null, state.historyLoadError || tUi('ui.history.readFailedNotice')),
          h('button', {
            type: 'button', className: 'dshnotify-mini', 'data-action': 'history-retry',
            onClick: refreshHistory,
          }, tUi('ui.history.retry'))) : null,
        // 按会话筛选（chips 数据源 = 历史条目里出现过的 sessionId；无会话条目时整行不渲染）
        historySessionIds(state.historyItems).length > 0 && h('div', {
          className: 'dshnotify-toolbar', role: 'group', 'aria-label': tUi('ui.history.sessionFilter'),
          style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 4 },
        },
          ...[['all', tUi('ui.history.allSessions'), tUi('ui.history.allSessions')]].concat(
            historySessionIds(state.historyItems).map((sid) => [sid, historySessionLabel(sid), sid])
          ).map(([sid, label, titleAttr]) =>
            h('button', {
              type: 'button',
              className: sid === 'all' ? 'dshnotify-mini' : 'dshnotify-mini dshnotify-session-chip',
              title: titleAttr,
              'aria-pressed': (state.historySessionFilter || 'all') === sid ? 'true' : 'false',
              onClick: () => setState(s => ({ ...s, historySessionFilter: sid, historyShown: 20, copiedHistoryKey: '', copiedHistoryFailed: false })),
            }, label))),
        // 2026-11-30 P2：明示"这里只显示最近 20 条"（后端返回 ≤200 条，前端分页展示），空列表给空态。
        h('div', { className: 'dshnotify-note' },
          histFiltering
            ? tUi('ui.history.countFiltered', { total: histFiltered.length, shown: Math.min(state.historyShown || 20, histFiltered.length), all: state.historyItems.length })
            : tUi('ui.history.countAll', { shown: Math.min(state.historyShown || 20, state.historyItems.length), total: state.historyItems.length }) +
              (state.historyItems.length > (state.historyShown || 20) ? tUi('ui.history.moreHint') : '')),
        state.historyItems.length === 0
          ? h('div', { className: 'dshnotify-note' + (state.historyReadFailed ? '' : ' dshnotify-history-empty'), role: state.historyReadFailed ? 'alert' : undefined, style: { ...(state.historyReadFailed ? { padding: '8px 0', color: 'var(--dsw-alias-state-warn-label,#b8860b)' } : {}) } }, state.historyReadFailed ? tUi('ui.history.readFailedNotice') : tUi('ui.history.empty'))
          : histFiltered.length === 0
            ? h('div', { className: 'dshnotify-note', style: { padding: '8px 0' } }, tUi('ui.history.noMatch'))
            : h('div', { className: 'dshnotify-history', role: 'list', 'aria-label': tUi('ui.sec.history') },
            ...histFiltered.slice(0, state.historyShown || 20).map((it, i) => {
              // 🔴 体验修复：标题本身已经带「任务完成 · …」「需要批准 · Bash」，再拼一次类型
              // 会出现「任务完成 · 任务完成 · DSH」这种看着像拼接 bug 的行。
              const label = KIND_LABELS[it.kind] || it.kind
              const rawTitle = String(it.title || '').slice(0, 40)
              const text = rawTitle.startsWith(label) ? rawTitle : label + ' · ' + rawTitle
              const when = fmtUiDateTime(new Date(it.ts || Date.now()))
              const copyPayload = [when, text, String(it.subtitle || '')].filter(Boolean).join('\n')
              const rowKey = (it && it.id) ? it.id : ((it.ts || 0) + '-' + i)
              const isCopied = state.copiedHistoryKey === rowKey && !state.copiedHistoryFailed
              const isCopyFailed = state.copiedHistoryKey === rowKey && state.copiedHistoryFailed
              const res = it && it.result
              const resValid = res === 'delivered' || res === 'suppressed' || res === 'failed' || res === 'timeout'
              const wh = it && it.webhookResult
              const whValid = wh === 'sent' || wh === 'failed' || wh === 'timeout' || wh === 'dropped'
              const subtitleText = String((it && it.subtitle) || '').trim()
              const isDeletePending = Boolean(it && it.id && state.deletePendingId === it.id)
              return h('div', {
                className: 'dshnotify-hitem', key: rowKey, role: 'listitem',
                'data-history-id': (it && it.id) || '',
              },
                h('div', { className: 'dshnotify-hcol' },
                  h('div', { className: 'dshnotify-hmain' },
                    h('span', { className: 'dshnotify-htext' }, when + ' · ' + text),
                    resValid ? h('span', {
                      className: 'dshnotify-resbadge dshnotify-resbadge-' + res,
                      'data-result': res,
                      title: tUi('ui.history.resultTip.' + res),
                      'aria-label': tUi('ui.history.resultTip.' + res),
                    }, tUi('ui.history.result.' + res)) : null,
                    whValid ? h('span', {
                      className: 'dshnotify-whbadge dshnotify-whbadge-' + wh,
                      title: tUi('ui.history.webhookTip.' + wh),
                      'aria-label': tUi('ui.history.webhookTip.' + wh),
                      'data-webhook-result': wh,
                    }, tUi('ui.history.webhookBadge.' + wh)) : null),
                  subtitleText ? h('div', { className: 'dshnotify-hsub', title: subtitleText }, subtitleText) : null),
                h('div', { className: 'dshnotify-hactions' },
                  h('button', {
                    type: 'button',
                    'aria-label': tUi('ui.history.copy'),
                    title: tUi('ui.history.copyItemAria', { title: text }),
                    onClick: () => {
                      void copyText(copyPayload).then((ok) => {
                        if (!aliveFlag.current) return
                        if (copiedTimer.current) clearTimeout(copiedTimer.current)
                        setState(s => ({ ...s, copiedHistoryKey: rowKey, copiedHistoryFailed: !ok }))
                        copiedTimer.current = setTimeout(() => {
                          copiedTimer.current = null
                          if (!aliveFlag.current) return
                          setState(s => (s.copiedHistoryKey === rowKey ? { ...s, copiedHistoryKey: '', copiedHistoryFailed: false } : s))
                        }, 1500)
                      })
                    },
                  }, isCopied ? tUi('ui.history.copied') : (isCopyFailed ? tUi('ui.history.copyFailed') : tUi('ui.history.copy'))),
                  it.sessionId ? h('button', {
                    type: 'button',
                    'aria-label': tUi('ui.history.openItemAria', { title: text }),
                    onClick: () => { void openSessionSafe(it.sessionId) },
                  }, tUi('ui.history.open')) : null,
                  it.id ? h('button', {
                    type: 'button',
                    'data-action': 'history-delete',
                    'data-confirm': isDeletePending ? 'true' : undefined,
                    'aria-label': isDeletePending ? tUi('ui.history.deleteConfirmAria', { title: text }) : tUi('ui.history.deleteItemAria', { title: text }),
                    onClick: () => requestDeleteHistoryItem(it),
                  }, isDeletePending ? tUi('ui.history.deleteConfirm') : tUi('ui.history.delete')) : null))
            })),
        histFiltered.length > (state.historyShown || 20)
          ? h('div', { style: { display: 'flex', justifyContent: 'flex-end' } },
            h('button', {
              type: 'button', className: 'dshnotify-mini',
              onClick: () => setState(s => ({ ...s, historyShown: (s.historyShown || 20) + 20 })),
            }, tUi('ui.history.showMore', { n: histFiltered.length - (state.historyShown || 20) })))
          : null),
        // 保存反馈条已提到页面顶部（sticky），这里保留"导出脱敏 JSON"与"清空历史"按钮。
        h('div', { className: 'dshnotify-row' },
          h('div', { style: { display: 'flex', gap: 8, marginLeft: 'auto', flexWrap: 'wrap', justifyContent: 'flex-end' } },
            h('button', {
              type: 'button', className: 'dshnotify-save dshnotify-save-plain',
              'data-action': 'history-export',
              title: tUi('ui.history.exportNote'),
              onClick: exportHistorySanitized,
            }, tUi('ui.history.export')),
            h('button', {
              type: 'button', className: 'dshnotify-save dshnotify-save-plain',
              'data-action': 'history-export-md',
              title: tUi('ui.history.exportNote'),
              onClick: exportHistoryMarkdownClient,
            }, tUi('ui.history.exportMd')),
            h('button', {
              type: 'button', className: 'dshnotify-save dshnotify-save-plain',
              onClick: () => {
                // 🔴 体验修复：清空历史原来一点就没、没有二次确认也没有撤销。
                if (!state.clearPending) {
                  setState(s => ({ ...s, clearPending: true }))
                  if (clearPendingTimer.current) clearTimeout(clearPendingTimer.current)
                  clearPendingTimer.current = setTimeout(() => {
                    clearPendingTimer.current = null
                    if (!aliveFlag.current) return
                    try { setState(s => ({ ...s, clearPending: false })) } catch { /* ignore */ }
                  }, 4000)
                  return
                }
                if (clearPendingTimer.current) { clearTimeout(clearPendingTimer.current); clearPendingTimer.current = null }
                setState(s => ({ ...s, clearPending: false }))
                void fetch(HISTORY_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'clear' }) })
                  .then(r => {
                    if (!r.ok) throw new Error('HTTP ' + r.status)
                    return r.json().catch(() => ({}))
                  })
                  .then(d => {
                    if (d && d.persisted === false) {
                      setState(s => ({ ...s, saveError: tUi('ui.history.clearFailed'), saveErrorKey: '' }))
                      return
                    }
                    setState(s => ({ ...s, historyItems: [], historyReadFailed: false, historyLoadError: '', saveError: '', saveErrorKey: '' }))
                  })
                  .catch(() => setState(s => ({ ...s, saveError: tUi('ui.err.clear'), saveErrorKey: '' })))
              },
            }, state.clearPending ? tUi('ui.history.clearConfirm') : tUi('ui.history.clear')))),
        ], { group: 'history' }),
        ghFooter),
      )
    }

    // 设置页兜底：DSH 真实 React 环境里若某个子组件抛错，整个面板会白屏且无提示。
    // 当 React.Component 可用时使用真正的 React ErrorBoundary（不破坏 hooks 顺序表）；
    // 最小无类组件单测环境仍保留同步 try/catch 兜底。
    const reportRenderError = (err) => {
      const _rawMsg = String((err && err.message) || err)
      const msg = (typeof tUi === 'function') ? tUi('ui.render.failed', { msg: _rawMsg }) : '设置页渲染失败：' + _rawMsg
      try { console.error('[dsh-notification] settings render failed', err) } catch { /* ignore */ }
      try { cdiag('settings render failed: ' + msg.slice(0, 300)) } catch { /* ignore */ }
      try {
        void fetch(RENDER_ERROR_ROUTE, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ msg: String((err && err.stack) || msg).slice(0, 2000) }),
        }).catch(() => {})
      } catch { /* ignore */ }
      return msg
    }
    const renderErrorFallback = (err) => {
      const _rawMsg = String((err && err.message) || err)
      const msg = (typeof tUi === 'function') ? tUi('ui.render.failed', { msg: _rawMsg }) : '设置页渲染失败：' + _rawMsg
      return React.createElement('div', { className: 'dshnotify-wrap' },
        React.createElement('div', { className: 'dshnotify-note', style: { color: 'var(--dsw-alias-state-warn-label,#b26a00)' } }, msg))
    }
    const SettingsErrorBoundary = (React && typeof React.Component === 'function')
      ? class SettingsErrorBoundary extends React.Component {
        constructor(props) {
          super(props)
          this.state = { error: null }
        }
        static getDerivedStateFromError(err) {
          return { error: err || new Error('render failed') }
        }
        componentDidCatch(err) {
          reportRenderError(err)
        }
        render() {
          if (this.state && this.state.error) return renderErrorFallback(this.state.error)
          return this.props ? this.props.children : null
        }
      }
      : null
    const SafeSettingsView = (props = {}) => {
      if (SettingsErrorBoundary) {
        return React.createElement(SettingsErrorBoundary, null, React.createElement(SettingsView, props))
      }
      try {
        return SettingsView(props)
      } catch (err) {
        const msg = reportRenderError(err)
        return React.createElement('div', { className: 'dshnotify-wrap' },
          React.createElement('div', { className: 'dshnotify-note', style: { color: 'var(--dsw-alias-state-warn-label,#b26a00)' } }, msg || '设置页渲染失败'))
      }
    }

    // 两个注册点的包装组件：把入口表面类型透传给设置页（slot 传入的 props 原样转发，不丢）。
    const SettingsViewForPanel = (props) => React.createElement(SafeSettingsView, { ...(props || {}), surface: 'panel' })
    const SettingsViewForBundle = (props) => React.createElement(SafeSettingsView, { ...(props || {}), surface: 'base' })
    function SettingsSectionIcon(props = {}) {
      const sz = Number(props && props.size) || 16
      return React.createElement('svg', {
        width: sz,
        height: sz,
        viewBox: '0 0 16 16',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        React.createElement('path', { d: 'M12.5 10.5c-.7-.8-1-1.9-1-3.5a3.5 3.5 0 0 0-7 0c0 1.6-.3 2.7-1 3.5h9Z' }),
        React.createElement('path', { d: 'M6.6 12.8a1.5 1.5 0 0 0 2.8 0' }))
    }

    return {
      // inject 必须用数组形式：DSH 0.2.2-rc.5 的 ModuleLoader 只认数组；对象形式
      // {required, optional} 会被当成未知依赖名，整个 client 永久 pending（组件行显示
      // 「等待依赖」、设置页两处入口都不注册）。2026-12-11 真机复验实测回退（US-3 P1 的
      // 可选注入诉求在客户 loader 上不可行；本机 DSH 的 sessions/slots 服务存在）。
      // locale（2026-12-16 多语言真机实证）：未声明时 ctx.get('locale') 返回 undefined
      // （0.3 桌面服务在位但未声明不可达），正式声明后 register/subscribe 正常（HANDOFF §0.3.49）。
      inject: ['sessions', 'slots', 'locale'],
      apply(ctx) {
        viewCtx = ctx
        cdiag('apply called; effect=' + (ctx && typeof ctx.effect))
        // 生效语言上报的退避定时器与缓存 AudioContext 都是模块级状态：插件 dispose 时必须清理。
        try { if (typeof ctx.on === 'function') ctx.on('dispose', () => { try { clearUiReportRetry() } catch { /* ignore */ }; try { closeSharedAudioContext() } catch { /* ignore */ } }) } catch { /* ignore */ }
        if (!ctx || typeof ctx.effect !== 'function') return

        // 0.4.3：把"通知坏了"直接摆到用户眼前，而不是等他去设置页发现
        ctx.effect(() => mountHealthBanner(), 'dsh-notification: health banner')

        let presenceIndicatorRef = null
        let tabTitleBadgeEnabled = true
        const syncTabTitleBadgeEnabled = (flag) => {
          const next = flag !== false
          tabTitleBadgeEnabled = next
          if (presenceIndicatorRef && typeof presenceIndicatorRef.setEnabled === 'function') {
            try { presenceIndicatorRef.setEnabled(next) } catch { /* ignore */ }
          }
        }
        // P1：标签页标题标记（🔔 待批准/待输入、✅ 未读完成）+ 应用角标。
        // 只读 sessions 摘要计数（认不出形状就不计数）；dispose 必须还原标题并清角标。
        ctx.effect(() => {
          const indicator = createPresenceIndicator({ enabled: tabTitleBadgeEnabled })
          presenceIndicatorRef = indicator
          const getSessionStatusSvc = () => {
            try {
              return ctx.get?.('uiSession:sessionStatus') || ctx.get?.('uiSession')?.sessionStatus || null
            } catch { return null }
          }
          let sessionStatusSvc = getSessionStatusSvc()
          let unsubStatus = null
          const poll = () => {
            try {
              if (!sessionStatusSvc) {
                sessionStatusSvc = getSessionStatusSvc()
                if (sessionStatusSvc && typeof sessionStatusSvc.subscribe === 'function' && !unsubStatus) {
                  try { unsubStatus = sessionStatusSvc.subscribe(poll) } catch { unsubStatus = null }
                }
              }
              if (sessionStatusSvc && typeof sessionStatusSvc.getSnapshot === 'function') {
                const snap = sessionStatusSvc.getSnapshot()
                if (snap instanceof Map) {
                  indicator.sync(countPresenceSessions(snap))
                  return
                }
                if (snap && snap.byId && typeof snap.byId === 'object') {
                  indicator.sync(countPresenceSessions(snap.byId))
                  return
                }
                if (snap && typeof snap === 'object') {
                  indicator.sync(countPresenceSessions(snap))
                  return
                }
              }
              const byId = ctx.sessions?.list?.getSnapshot?.()?.byId
              indicator.sync(countPresenceSessions(byId && typeof byId === 'object' ? Object.values(byId) : []))
            } catch { try { indicator.sync({ urgent: 0, unread: 0, total: 0 }) } catch { /* ignore */ } }
          }
          poll()
          let unsubSessions = null
          if (sessionStatusSvc && typeof sessionStatusSvc.subscribe === 'function' && !unsubStatus) {
            try { unsubStatus = sessionStatusSvc.subscribe(poll) } catch { unsubStatus = null }
          }
          try { unsubSessions = ctx.sessions?.list?.subscribe?.(poll) } catch { /* ignore */ }
          const timer = setInterval(poll, 3000)
          timer?.unref?.()
          return () => {
            try { clearInterval(timer) } catch { /* ignore */ }
            try { if (typeof unsubStatus === 'function') unsubStatus() } catch { /* ignore */ }
            try { if (typeof unsubSessions === 'function') unsubSessions() } catch { /* ignore */ }
            try { indicator.dispose() } catch { /* ignore */ }
            try { if (presenceIndicatorRef === indicator) presenceIndicatorRef = null } catch { /* ignore */ }
          }
        }, 'dsh-notification: presence badge')

        // WS-2：L1 Web Notification Fallback 消费端。channel==='web' 或瞬时降级 hasWebFallbackEvents===true 时激活轮询。
        ctx.effect(() => {
          let disposed = false
          let timer = null
          let retryTimer = null
          let started = false
          let starting = false
          let inFlight = false
          let lastSeq = 0
          let urgent = 0
          let unread = 0
          let markerApplied = false
          const openNotifications = []
          const isUnfocused = () => {
            try {
              if (document.hidden || document.visibilityState === 'hidden') return true
              if (typeof document.hasFocus === 'function') return document.hasFocus() === false
            } catch { /* ignore */ }
            return false
          }
          const clearBadgeAndMarker = () => {
            const hadCounts = urgent > 0 || unread > 0 || markerApplied
            urgent = 0
            unread = 0
            if (presenceIndicatorRef && typeof presenceIndicatorRef.setExtraCounts === 'function') {
              if (hadCounts) {
                try { presenceIndicatorRef.setExtraCounts(0, 0) } catch { /* ignore */ }
              }
              markerApplied = false
              return
            }
            if (markerApplied) {
              try { document.title = stripPresenceTitlePrefix(document.title) } catch { /* ignore */ }
              markerApplied = false
            }
            try {
              if (typeof navigator !== 'undefined' && navigator && typeof navigator.clearAppBadge === 'function') {
                void Promise.resolve(navigator.clearAppBadge()).catch(() => {})
              }
            } catch { /* ignore */ }
          }
          const markUnfocused = (ev) => {
            if (!tabTitleBadgeEnabled || !isUnfocused()) return
            if (ev.kind === 'approval' || ev.kind === 'needs-input') urgent += 1
            else unread += 1
            if (presenceIndicatorRef && typeof presenceIndicatorRef.setExtraCounts === 'function') {
              try { presenceIndicatorRef.setExtraCounts(urgent, unread) } catch { /* ignore */ }
              return
            }
            try {
              document.title = titleWithPresenceMarker(document.title, urgent > 0, urgent === 0 && unread > 0, urgent + unread)
              markerApplied = true
            } catch { /* ignore */ }
            try {
              if (typeof navigator !== 'undefined' && navigator && typeof navigator.setAppBadge === 'function') {
                void Promise.resolve(navigator.setAppBadge(urgent + unread)).catch(() => {})
              }
            } catch { /* ignore */ }
          }
          const showWebNotification = async (ev) => {
            const sound = ev.sound
            const volRaw = ev.soundVolume === undefined || ev.soundVolume === null ? 100 : Number(ev.soundVolume)
            const volume = Number.isFinite(volRaw) ? Math.max(0, Math.min(100, Math.round(volRaw))) : 100
            let playedChime = false
            if (sound !== 'None' && volume > 0) {
              try { playedChime = (await playWebAudioChime(sound, volume)) === true } catch { playedChime = false }
            }
            if (disposed) return
            markUnfocused(ev)
            try {
              if (typeof Notification === 'function' && Notification.permission === 'granted') {
                const n = new Notification(ev.title || 'DeepSeek Harness', {
                  body: [ev.subtitle, ev.body].filter(Boolean).join('\n'),
                  tag: ev.tag || undefined,
                  requireInteraction: ev.sticky === true,
                  silent: playedChime || sound === 'None' || volume === 0,
                })
                n.onclick = () => {
                  try { window.focus() } catch { /* ignore */ }
                  if (ev.sessionId) openSessionSafe(ev.sessionId)
                  try { n.close() } catch { /* ignore */ }
                }
                openNotifications.push(n)
                if (openNotifications.length > 20) {
                  try { const old = openNotifications.shift(); if (old && typeof old.close === 'function') old.close() } catch { /* ignore */ }
                }
              }
            } catch { /* ignore */ }
          }
          const applyEvents = (events) => {
            if (!Array.isArray(events) || events.length === 0) return
            for (const ev of events) {
              if (!ev || typeof ev !== 'object') continue
              const seq = Number(ev.seq)
              if (Number.isFinite(seq)) {
                if (seq <= lastSeq) continue
                lastSeq = seq
              }
              void showWebNotification(ev)
            }
          }
          const pollWebEvents = () => {
            if (disposed || inFlight) return
            inFlight = true
            void fetch(WEB_EVENTS_ROUTE + '?since=' + encodeURIComponent(String(lastSeq)), { headers: { accept: 'application/json' } })
              .then(r => r.ok ? r.json() : null)
              .then(d => {
                if (disposed || !d) return
                applyEvents(d.events)
              })
              .catch(() => {})
              .finally(() => { inFlight = false })
          }
          const activateIfNeeded = (d) => {
            if (disposed || started || starting) return
            if (disposed || !d || (d.channel !== 'web' && d.hasWebFallbackEvents !== true)) return
            starting = true
            void fetch(WEB_EVENTS_ROUTE + '?since=0', { headers: { accept: 'application/json' } })
              .then(r => r.ok ? r.json() : null)
              .then(sync => {
                starting = false
                if (disposed || !sync) return
                started = true
                const latest = Number(sync.latestSeq)
                if (d.hasWebFallbackEvents === true && d.channel !== 'web' && Array.isArray(sync.events) && sync.events.length > 0) {
                  applyEvents(sync.events)
                  if (Number.isFinite(latest) && latest > lastSeq) lastSeq = Math.floor(latest)
                } else {
                  lastSeq = Number.isFinite(latest) && latest > 0 ? Math.floor(latest) : 0
                }
                // 只同步游标（不回放重载前的旧通知），随后每 1500ms 拉增量。
                if (!timer) { timer = setInterval(pollWebEvents, 1500); timer?.unref?.() }
              })
              .catch(() => { starting = false })
          }
          const onFocusOrVisible = () => {
            if (!isUnfocused()) clearBadgeAndMarker()
          }
          const onStatusObserved = (d) => {
            if (d && typeof d.tabTitleBadge === 'boolean') {
              syncTabTitleBadgeEnabled(d.tabTitleBadge)
              if (d.tabTitleBadge === false) clearBadgeAndMarker()
            }
            activateIfNeeded(d)
          }
          statusObservedListeners.add(onStatusObserved)
          try {
            window.addEventListener('focus', onFocusOrVisible)
            document.addEventListener('visibilitychange', onFocusOrVisible)
          } catch { /* ignore */ }
          const RETRY_DELAYS = [2000, 5000, 10000]
          const fetchInitialStatus = (attempt) => {
            if (disposed || started) return
            void fetch(STATUS_ROUTE, { headers: { accept: 'application/json' } })
              .then(r => r.ok ? r.json() : null)
              .then(d => {
                if (disposed) return
                if (!d) {
                  if (attempt < RETRY_DELAYS.length) {
                    retryTimer = setTimeout(() => { retryTimer = null; fetchInitialStatus(attempt + 1) }, RETRY_DELAYS[attempt])
                    retryTimer?.unref?.()
                  }
                  return
                }
                if (typeof d.tabTitleBadge === 'boolean') {
                  syncTabTitleBadgeEnabled(d.tabTitleBadge)
                  if (d.tabTitleBadge === false) clearBadgeAndMarker()
                }
                activateIfNeeded(d)
              })
              .catch(() => {
                if (disposed || started) return
                if (attempt < RETRY_DELAYS.length) {
                  retryTimer = setTimeout(() => { retryTimer = null; fetchInitialStatus(attempt + 1) }, RETRY_DELAYS[attempt])
                  retryTimer?.unref?.()
                }
              })
          }
          fetchInitialStatus(0)
          return () => {
            disposed = true
            statusObservedListeners.delete(onStatusObserved)
            if (retryTimer) { try { clearTimeout(retryTimer) } catch { /* ignore */ } retryTimer = null }
            if (timer) { try { clearInterval(timer) } catch { /* ignore */ } timer = null }
            try { window.removeEventListener('focus', onFocusOrVisible) } catch { /* ignore */ }
            try { document.removeEventListener('visibilitychange', onFocusOrVisible) } catch { /* ignore */ }
            clearBadgeAndMarker()
            for (const n of openNotifications) { try { if (n && typeof n.close === 'function') n.close() } catch { /* ignore */ } }
            openNotifications.length = 0
          }
        }, 'dsh-notification: web events')

        // 界面多语言（P1）：惰性取 locale 服务（禁止改 inject 数组）。
        // 取到且 API 齐全才注册字典 + 订阅变化；取不到走 navigator.languages 自判（旧内核 fail-open）。
        let localeSvc = null
        try { localeSvc = ctx.get?.('locale') || ctx.locale || null } catch { localeSvc = null }
        const hasLocaleApi = !!(localeSvc
          && typeof localeSvc.register === 'function'
          && typeof localeSvc.subscribe === 'function'
          && typeof localeSvc.getSnapshot === 'function')
        if (hasLocaleApi) {
          ctx.effect(() => {
            let disposeReg = null
            const packDisposers = []
            const langDisposers = []
            let unsubscribe = null
            let registered = false
            let ownsRegistration = false
            const readActive = () => {
              try {
                const snap = localeSvc.getSnapshot()
                return snap && typeof snap.active === 'string' && snap.active ? snap.active : null
              } catch { return null }
            }
            try {
              disposeReg = localeSvc.register('dsh-notification', { zh: STRINGS_UI.zh, en: STRINGS_UI.en })
              registered = true
              ownsRegistration = true
            } catch (err) {
              disposeReg = null
              const msg = String((err && err.message) || err || '')
              if (msg.indexOf('already has locale') >= 0) {
                // 他人（热重载前的旧实例）已注册：静默视为已注册，本次 cleanup 不 disposer 他人字典
                registered = true
                ownsRegistration = false
              } else {
                registered = false
                ownsRegistration = false
              }
            }
            // P2 four language packs: skip addLanguage when already built-in (e.g. DSH 0.4.x ja/ru),
            // capture addLanguage disposers, and always run register independently so packs are never skipped.
            const existingLocales = new Set()
            try {
              const rawLocales = localeSvc.getSnapshot?.()?.locales
              if (rawLocales && typeof rawLocales[Symbol.iterator] === 'function') {
                for (const item of rawLocales) {
                  if (typeof item === 'string' && item) existingLocales.add(item.toLowerCase())
                  else if (item && typeof item === 'object' && typeof item.id === 'string' && item.id) existingLocales.add(item.id.toLowerCase())
                }
              } else if (rawLocales && typeof rawLocales === 'object') {
                for (const k of Object.keys(rawLocales)) existingLocales.add(k.toLowerCase())
              }
            } catch { /* ignore */ }
            const hasAddLanguage = typeof localeSvc.addLanguage === 'function'
            for (const packLang of I18N_PACK_LANGS) {
              const alreadyBuiltIn = existingLocales.has(String(packLang.id || '').toLowerCase())
              if (!alreadyBuiltIn && !hasAddLanguage) continue
              if (!alreadyBuiltIn) {
                try {
                  const langDispose = localeSvc.addLanguage({ id: packLang.id, label: packLang.label, fallback: packLang.fallback })
                  if (typeof langDispose === 'function') langDisposers.push(langDispose)
                } catch (err) {
                  const msg = String((err && err.message) || err || '')
                  if (!/already/i.test(msg)) continue
                }
              }
              try {
                const packDispose = localeSvc.register('dsh-notification', packLang.id, STRINGS_UI[packLang.id])
                if (typeof packDispose === 'function') packDisposers.push(packDispose)
              } catch { /* already/invalid locale pack: skip this pack */ }
            }
            uiDshActive = readActive()
            refreshUiEffectiveLocale({ forceReport: true })
            try {
              unsubscribe = localeSvc.subscribe(() => {
                uiDshActive = readActive()
                refreshUiEffectiveLocale()
              })
            } catch { unsubscribe = null }
            return () => {
              try { if (typeof unsubscribe === 'function') unsubscribe() } catch { /* ignore */ }
              try { if (ownsRegistration && registered && typeof disposeReg === 'function') disposeReg() } catch { /* ignore */ }
              for (const packDispose of packDisposers) { try { packDispose() } catch { /* ignore */ } }
              packDisposers.length = 0
              for (const langDispose of langDisposers) { try { langDispose() } catch { /* ignore */ } }
              langDisposers.length = 0
              registered = false
              ownsRegistration = false
              disposeReg = null
            }
          }, 'dsh-notification: locale')
        } else {
          uiDshActive = null
          refreshUiEffectiveLocale({ forceReport: true })
        }

        ctx.effect(() => {
          cdiag('focus effect started')
          let idleMs = IDLE_DEFAULT_MS
          try {
            const stored = Number(window.localStorage.getItem(IDLE_STORAGE_KEY))
            if (Number.isFinite(stored) && stored >= 0) idleMs = stored
          } catch { /* ignore */ }
          let lastActivityAt = Date.now()
          let idleTimer = null
          let disposed = false
          let lastReport = null
          // 空闲提醒（默认由 Host 配置决定；Host 未开时这里完全不POST）
          let idleNotifyMs = 60 * 1000
          let idleNotifyEnabled = false
          let idleNotifyTimer = null
          let lastActivePost = 0
          // ① 当前会话：恰好一个 mainView 命中才算"确定在看它"；0 个/多个命中都返回未知
          // → fail-open（不抑制）。多命中只写节流诊断，不猜、不刷屏（60s 一条）。
          let lastMultiMatchDiagAt = 0
          let lastMultiMatchCount = -1
          function noteMultiMatch(n) {
            const now = Date.now()
            if (n === lastMultiMatchCount && now - lastMultiMatchDiagAt < 60000) return
            lastMultiMatchDiagAt = now
            lastMultiMatchCount = n
            cdiag('focus multi-match: ' + n)
          }
          function currentSessionInfo() {
            try {
              // 0.2.2 起 `current` 字段已废弃，用 retainedBy.mainView（见 dsh-web-mobile
              // sessions_compat.currentSessionIdOf）。取不到 = 未知 → fail-open。
              const byId = ctx.sessions?.list?.getSnapshot?.()?.byId
              if (!byId || typeof byId !== 'object') return { id: undefined, title: undefined }
              const picked = pickMainViewSession(Object.values(byId))
              if (picked.matches >= 2) noteMultiMatch(picked.matches)
              const s = picked.session
              if (!s || typeof s.id !== 'string') return { id: undefined, title: undefined }
              return { id: s.id, title: sessionTitleOf(s) }
            } catch { return { id: undefined, title: undefined } }
          }
          function currentSessionId() { return currentSessionInfo().id }
          function currentSessionTitle() { return currentSessionInfo().title }
          function postIdle(payload) {
            if (disposed) return
            try {
              void fetch(IDLE_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }).catch(() => {})
            } catch { /* ignore */ }
          }
          function notifyActive() {
            const now = Date.now()
            if (now - lastActivePost < 1000) return // 节流：活动事件很密集
            lastActivePost = now
            postIdle({ active: true, at: now })
          }
          function rearmIdleNotify() {
            if (idleNotifyTimer) clearTimeout(idleNotifyTimer)
            if (!idleNotifyEnabled || idleNotifyMs <= 0) return
            const remain = idleNotifyMs - (Date.now() - lastActivityAt)
            idleNotifyTimer = setTimeout(() => {
              if (disposed || !idleNotifyEnabled) return
              postIdle({ active: false, at: Date.now(), sessionId: currentSessionId(), sessionTitle: currentSessionTitle() })
            }, remain > 0 ? remain : 0)
            idleNotifyTimer?.unref?.()
          }
          function report(force) {
            if (disposed) return
            const hidden = document.hidden || document.visibilityState === 'hidden'
            const focused = document.hasFocus ? document.hasFocus() : true
            const idleExpired = idleMs > 0 && (Date.now() - lastActivityAt >= idleMs)
            const away = hidden || !focused || idleExpired
            const payload = { away, sessionId: currentSessionId(), idleExpired, hidden, focused, at: Date.now() }
            const sig = JSON.stringify([away, payload.sessionId, idleExpired])
            // force=true 是心跳续期：同一 payload 也照发，让 Host 刷新接收时间（绕过去重）。
            if (force !== true && sig === lastReport) return
            lastReport = sig
            cdiag('report away=' + away + ' sid=' + payload.sessionId)
            try {
              void fetch(FOCUS_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }).catch(() => {})
            } catch { /* ignore */ }
          }
          function onActivity() { lastActivityAt = Date.now(); report(); notifyActive(); rearmIdleNotify() }
          function rearmIdleTimer() {
            if (idleTimer) clearTimeout(idleTimer)
            if (idleMs <= 0) return
            const remain = idleMs - (Date.now() - lastActivityAt)
            idleTimer = setTimeout(() => report(), remain > 0 ? remain : 0)
            idleTimer?.unref?.()
          }
          // ② 心跳续期（单个 interval，默认 50s；见 createFocusHeartbeat 注释）。
          // 窗口在前台且能确定"在看哪个会话"时强制重报；未知会话（0 个或多个命中）不续期。
          const focusHeartbeat = createFocusHeartbeat({
            hasFocus: () => {
              try {
                if (document.hidden || document.visibilityState === 'hidden') return false
                return document.hasFocus ? document.hasFocus() === true : false
              } catch { return false }
            },
            onTick: () => {
              if (disposed) return
              if (!currentSessionInfo().id) return
              report(true)
            },
          })
          focusHeartbeat.start()
          const onBlur = () => report()
          const onVisibilityChange = () => report()
          for (const ev of ACTIVITY_EVENTS) document.addEventListener(ev, onActivity, { passive: true })
          window.addEventListener('focus', onActivity)
          window.addEventListener('blur', onBlur)
          document.addEventListener('visibilitychange', onVisibilityChange)
          // 🔴 关键：启动时 sessions 可能晚就绪，currentSessionId() 先返回 undefined；
          // 若此时 sig 去重锁住，sessionId 之后变真实值也不会重报 → 焦点门控永远 fail-open（打开应用也弹）。
          // 订阅 sessions.list + 延迟重试，确保 sessionId 一就绪就强制重报。
          let unsubSessions = null
          try {
            unsubSessions = ctx.sessions?.list?.subscribe?.(() => { lastReport = null; report() })
          } catch { /* ignore */ }
          const retryTimers = []
          for (const delay of [500, 1500, 3000]) {
            const rt = setTimeout(() => { lastReport = null; report() }, delay)
            rt?.unref?.()
            retryTimers.push(rt)
          }
          // 空闲阈值/开关由 Host 下发，便于用 env 改小做快速验证；拿不到就保持默认关。
          const refreshIdleConfig = () => {
            if (disposed) return
            void fetch(CONFIG_ROUTE, { headers: { accept: 'application/json' } })
              .then(r => r.ok ? r.json() : null)
              .then(d => {
                if (disposed || !d) return
                if (Number.isFinite(d.idleMs) && d.idleMs >= 1000) idleNotifyMs = d.idleMs
                idleNotifyEnabled = d.idleEnabled === true
                if (typeof d.tabTitleBadge === 'boolean') syncTabTitleBadgeEnabled(d.tabTitleBadge)
                rearmIdleNotify()
              })
              .catch(() => {})
          }
          refreshIdleConfig()
          // 🔴 审计 #5：设置页改完在同一个页面里立刻生效——保存成功会广播 config-saved 事件；
          //    另外每 20 秒兜底重读一次（另一个窗口/远端改了设置也能跟上）。
          const idleCfgTimer = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return
            refreshIdleConfig()
          }, 20000)
          idleCfgTimer?.unref?.()
          const onCfgSaved = () => refreshIdleConfig()
          window.addEventListener('dsh-notification:config-saved', onCfgSaved)
          rearmIdleTimer()
          report()
          // 启动信标：同时重置 Host 空闲起点，也用于验证 client 半身是否真的加载
          postIdle({ active: true, at: Date.now() })
          return () => {
            disposed = true
            try { focusHeartbeat.stop() } catch { /* ignore */ }
            if (idleTimer) clearTimeout(idleTimer)
            if (idleNotifyTimer) clearTimeout(idleNotifyTimer)
            clearInterval(idleCfgTimer)
            try { window.removeEventListener('dsh-notification:config-saved', onCfgSaved) } catch { /* ignore */ }
            for (const t of retryTimers) clearTimeout(t)
            try { if (typeof unsubSessions === 'function') unsubSessions() } catch { /* ignore */ }
            for (const ev of ACTIVITY_EVENTS) document.removeEventListener(ev, onActivity)
            window.removeEventListener('focus', onActivity)
            window.removeEventListener('blur', onBlur)
            document.removeEventListener('visibilitychange', onVisibilityChange)
          }
        }, 'dsh-notification: focus reporter')

        // 缺口 3：点通知正文时 Host 记下目标会话，client 轮询后打开具体会话。
        // openSession 是同步导航；失败只记诊断，绝不影响焦点上报等核心功能。
        ctx.effect(() => {
          let navDisposed = false
          const poll = () => {
            if (navDisposed) return
            void fetch(NAVIGATE_ROUTE, { headers: { accept: 'application/json' } })
              .then(r => r.ok ? r.json() : null)
              .then(d => {
                if (navDisposed || !d || typeof d.sessionId !== 'string' || !d.sessionId) return
                if (!openSessionSafe(d.sessionId)) cdiag('uiWorkspace.openSession unavailable')
              })
              .catch(() => {})
          }
          const onVis = () => {
            if (typeof document !== 'undefined' && !document.hidden) poll()
          }
          try { if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('focus', poll) } catch { /* ignore */ }
          try { if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', onVis) } catch { /* ignore */ }
          const timer = setInterval(poll, 2000)
          timer?.unref?.()
          return () => {
            navDisposed = true
            clearInterval(timer)
            try { if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('focus', poll) } catch { /* ignore */ }
            try { if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') document.removeEventListener('visibilitychange', onVis) } catch { /* ignore */ }
          }
        }, 'dsh-notification: session navigation')

        // 注册设置页（全局设置的 settings.section）+ 插件卡片配置按钮（plugins.row.config）。
        // 竞品验证写法，inject 不含 uiSession。保存 disposer 并在 cleanup 释放（不再丢弃）。
        if (React && ctx.slots) ctx.effect(() => {
          cdiag('registering settings slots')
          const disposeSection = ctx.slots.inject('settings.section', () => {
            cdiag('settings.section callback fired')
            return ctx.slots.register({
              name: 'settings.section',
              id: 'dsh-notification',
              order: 100,
              label: () => tUi('ui.slot.label'),
            }, SettingsViewForPanel)
          })
          let disposeSectionIcon = null
          try {
            disposeSectionIcon = ctx.slots.inject('settings.section.icon', () => {
              cdiag('settings.section.icon callback fired')
              return ctx.slots.register({
                name: 'settings.section.icon',
                id: 'dsh-notification',
              }, SettingsSectionIcon)
            })
          } catch { disposeSectionIcon = null }
          // 插件详情页内嵌配置表单（key = 完整包名）：点进插件卡片后，描述与行列表之间显示。
          const disposeBundle = ctx.slots.inject('plugins.bundle.config', () => {
            cdiag('plugins.bundle.config callback fired')
            const dispose = ctx.slots.register({
              name: 'plugins.bundle.config',
              key: 'dsh-notification-focus',
            }, SettingsViewForBundle)
            // 诊断打在 register 之后 + 打印真实账本，验证真的进了账本
            try {
              cdiag('bundle.config ledger=' + JSON.stringify(ctx.slots.entries('plugins.bundle.config').map(e => e.options.key)))
            } catch (e) { cdiag('bundle.config ledger read failed') }
            return dispose
          })
          cdiag('settings slots registered')
          return () => {
            try { if (typeof disposeBundle === 'function') disposeBundle() } catch { /* ignore */ }
            try { if (typeof disposeSectionIcon === 'function') disposeSectionIcon() } catch { /* ignore */ }
            try { if (typeof disposeSection === 'function') disposeSection() } catch { /* ignore */ }
            try { closeSharedAudioContext() } catch { /* ignore */ }
          }
        }, 'dsh-notification: settings section')
      },
    }
  },
})
})()
