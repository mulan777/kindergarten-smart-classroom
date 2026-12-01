/**
 * 语音提示词典：服务端预生成对应 mp3 放到 /territory/audio/<key>.mp3，
 * 前端按 key 顺序播放，不依赖安卓平板自带的 TTS 引擎。
 */

export const VOICE_PROMPTS: Record<string, string> = {
  // 开场与通用
  welcome: "欢迎来到占地盘游戏！",
  wait_teacher: "请看大屏幕，听老师讲规则哦。",
  pick_kid: "请点一点自己的动物头像，找到自己吧！",
  confirm_kid: "抽签好啦！请新搭档点一点自己的头像确认哦。",
  pick_role: "你们商量一下，谁当派派，谁当麦麦？",
  pick_color: "请选一种你喜欢的插钉颜色吧！",
  pick_first: "商量一下，谁先开始呢？",
  conflict: "你们选一样啦，商量一下吧！",

  // 角色与颜色
  role_paipai: "派派",
  role_maimai: "麦麦",
  color_red: "红色",
  color_yellow: "黄色",

  // 掷骰与转盘
  turn_dice: "轮到你啦，点一点骰子吧！",
  turn_spinner: "轮到你啦，转一转大转盘吧！",
  rolled_prefix: "掷出了",
  spun_prefix: "转到了",
  take_hint: "请拿一样多的插钉放到木棍旁边，拿好点对勾！",
  take_left_hint: "盘子里剩下的插钉不够啦，把剩下的全拿出来吧！",
  take_ok: "拿对啦，真棒！",
  take_wrong: "和上面的数字一样多吗？请好朋友帮你数一数吧！",

  // 一一对应比较
  judge_start: "都拿好啦！比一比，谁的插钉多？请各自点一点吧！",
  judge_right: "太棒啦，你们都比对啦！",
  judge_wrong: "再仔细看一看，一个对一个连起来，谁有多出来的呢？",
  judge_reveal: "看发光的地方，多出来的一方把插钉插进地盘吧！",
  tie: "一样多！谁都不插，再来一次吧！",
  plant_hint: "多的一方，把木棍旁的插钉插进自己的地盘里吧！",
  plant_done: "插好啦，下一回合！",

  // 结束比地盘
  final_start: "插钉用完啦！比一比，谁占的地盘大？",
  final_right: "真厉害，比对啦！",
  final_wrong: "一列对一列看一看，哪边占的格子更多呢？",
  final_done: "这局玩完啦，合作得真棒！",

  // 抽签与环节切换
  lottery_start: "现在开始抽签，看看第二局谁和谁一组吧！",
  lottery_done: "抽签完成！快找到你的新搭档和对应的平板吧！",
  game2_intro: "第二局升级啦！骰子变成了数字1到7的大转盘，玩法还是一样的哦！",
  review_start: "请大家放下平板，看大屏幕，一起来交流吧！",
  help_sent: "已经叫老师啦，请稍等一下哦。",

  // 数字 1–20
  n1: "1",
  n2: "2",
  n3: "3",
  n4: "4",
  n5: "5",
  n6: "6",
  n7: "7",
  n8: "8",
  n9: "9",
  n10: "10",
  n11: "11",
  n12: "12",
  n13: "13",
  n14: "14",
  n15: "15",
  n16: "16",
  n17: "17",
  n18: "18",
  n19: "19",
  n20: "20",

  // 平板编号 1–8
  tablet_1: "1号平板",
  tablet_2: "2号平板",
  tablet_3: "3号平板",
  tablet_4: "4号平板",
  tablet_5: "5号平板",
  tablet_6: "6号平板",
  tablet_7: "7号平板",
  tablet_8: "8号平板"
};

export type VoiceKey = keyof typeof VOICE_PROMPTS;

export function numberVoiceKey(n: number): VoiceKey | null {
  const k = `n${Math.round(n)}`;
  return k in VOICE_PROMPTS ? (k as VoiceKey) : null;
}

export function tabletVoiceKey(t: number): VoiceKey | null {
  const k = `tablet_${t}`;
  return k in VOICE_PROMPTS ? (k as VoiceKey) : null;
}
