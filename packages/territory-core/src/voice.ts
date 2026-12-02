/**
 * 语音提示词典：服务端已预生成固定 mp3 存放在 /territory/audio/<key>.mp3，
 * 其余新增温和提示亦可通过 /territory/tts 动态缓存生成。
 */

export const VOICE_PROMPTS: Record<string, string> = {
  // 开场与通用
  welcome: "欢迎来到占地盘游戏！",
  wait_teacher: "请看大屏幕，听老师讲规则哦。",
  pick_kid: "请点一点自己的动物头像，找到自己吧！",
  confirm_kid: "抽签好啦！请新搭档点一点自己的头像确认哦。",
  conflict: "你们选一样啦，商量一下吧！",

  // 角色与颜色
  role_paipai: "派派",
  role_maimai: "麦麦",
  color_red: "红色",
  color_yellow: "黄色",

  // 掷骰与转盘（仅播报点数，不替孩子做主、不锁先后）
  pick_first: "商量一下，谁先开始呢？",
  turn_dice: "轮到你啦，点一点骰子吧！",
  turn_spinner: "轮到你啦，转一转大转盘吧！",
  rolled_prefix: "掷出了",
  spun_prefix: "转到了",
  plant_done: "插好啦，下一回合！",

  // 结束比地盘
  final_start: "插钉用完啦！比一比，谁占的地盘大？",
  final_done: "这局玩完啦，合作得真棒！",

  // 抽签与环节切换
  lottery_start: "现在开始抽签，看看第二局谁和谁一组吧！",
  lottery_done: "抽签完成！快找到你的新搭档和对应的平板吧！",
  game2_intro: "第二局升级啦！骰子变成了数字1到7的大转盘，玩法还是一样的哦！",
  review_start: "请大家放下平板，看大屏幕，一起来交流吧！",
  timeup_curtain: "时间到啦！请小朋友们放下平板，回到小椅子上看大屏幕吧！",
  help_sent: "已经叫老师啦，请稍等一下哦。",

  // 分步规则微动画（方案A：3步可停顿讲解）
  rule_step1:
    "看！左边是派派的红钉盘，右边是麦麦的黄钉盘，上面小碟里有数字骰子，中间是分界长木棍和两片果园地盘。开始前，两个好朋友要先商量好谁坐左边、谁坐右边、谁先掷骰子哦！",
  rule_step2_ask:
    "派派掷出5，拿5颗红钉从红旗起点排好；麦麦掷出3，拿3颗黄钉一个对一个对齐！小朋友们快看，谁的插钉多？你是怎么看出来的？",
  rule_step2_ans:
    "看发光的连线，一个对一个比，红钉多出2颗！所以多的一方把木棍旁的5颗红钉全部插进自己的地盘里；少的一方不插，把3颗黄钉收回自己的盘子里！",
  rule_step3_ask:
    "咦！这一轮两边都掷出了4，木棍两边都是4颗插钉，一样多！小朋友们猜一猜，一样多的时候该怎么办呢？",
  rule_step3_ans:
    "答对啦！一样多的时候，谁都不插进地盘，大家把插钉收回各自的盘子里，重新再掷一次！",
  rule_step3_end:
    "一直这样轮流玩下去，只要有一方盘子里的插钉全部用完，游戏就结束啦！最后排排队比一比，看看谁占的地盘大！",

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
