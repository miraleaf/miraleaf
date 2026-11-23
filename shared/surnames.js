/**
 * Chinese family names in pinyin, for citation keys: a key is made of the
 * first author's family name, and one written in Chinese characters has no
 * letters to take. The common single-character names (simplified and
 * traditional forms) and the compound ones; a name that is not here gives
 * no answer, and the key falls back as it does for an unknown author.
 */

const SINGLE = `
王wang 李li 张zhang 張zhang 刘liu 劉liu 陈chen 陳chen 杨yang 楊yang 黄huang 黃huang 赵zhao 趙zhao 吴wu 吳wu 周zhou 徐xu 孙sun 孫sun 马ma 馬ma 朱zhu 胡hu 郭guo 何he 林lin 罗luo 羅luo 高gao
郑zheng 鄭zheng 梁liang 谢xie 謝xie 宋song 唐tang 许xu 許xu 韩han 韓han 邓deng 鄧deng 冯feng 馮feng 曹cao 彭peng 曾zeng 肖xiao 萧xiao 蕭xiao 田tian 董dong 潘pan 袁yuan 蔡cai 蒋jiang 蔣jiang
余yu 于yu 杜du 叶ye 葉ye 程cheng 魏wei 苏su 蘇su 吕lyu 呂lyu 丁ding 任ren 卢lu 盧lu 姚yao 沈shen 钟zhong 鍾zhong 姜jiang 崔cui 谭tan 譚tan 陆lu 陸lu 汪wang 范fan 範fan 金jin 石shi 廖liao
贾jia 賈jia 夏xia 韦wei 韋wei 傅fu 付fu 方fang 白bai 邹zou 鄒zou 孟meng 熊xiong 秦qin 邱qiu 江jiang 尹yin 薛xue 闫yan 閆yan 阎yan 閻yan 段duan 雷lei 侯hou 龙long 龍long 史shi 陶tao 黎li
贺he 賀he 顾gu 顧gu 毛mao 郝hao 龚gong 龔gong 邵shao 万wan 萬wan 钱qian 錢qian 严yan 嚴yan 覃qin 武wu 戴dai 莫mo 孔kong 向xiang 汤tang 湯tang 常chang 温wen 溫wen 康kang 施shi 文wen
牛niu 樊fan 葛ge 邢xing 安an 齐qi 齊qi 易yi 乔qiao 喬qiao 伍wu 庞pang 龐pang 颜yan 顏yan 倪ni 庄zhuang 莊zhuang 聂nie 聶nie 章zhang 鲁lu 魯lu 岳yue 翟zhai 殷yin 詹zhan 申shen 欧ou 歐ou
耿geng 关guan 關guan 兰lan 蘭lan 焦jiao 俞yu 左zuo 柳liu 甘gan 祝zhu 包bao 宁ning 寧ning 尚shang 符fu 舒shu 阮ruan 柯ke 纪ji 紀ji 梅mei 童tong 凌ling 毕bi 畢bi 单shan 單shan 季ji 裴pei
霍huo 涂tu 成cheng 苗miao 谷gu 盛sheng 曲qu 翁weng 冉ran 骆luo 駱luo 蓝lan 藍lan 路lu 游you 辛xin 靳jin 管guan 柴chai 蒙meng 鲍bao 鮑bao 华hua 華hua 喻yu 祁qi 蒲pu 房fang 滕teng 屈qu
饶rao 饒rao 解xie 牟mou 艾ai 尤you 阳yang 陽yang 时shi 時shi 穆mu 农nong 農nong 司si 卓zhuo 古gu 吉ji 缪miao 繆miao 简jian 簡jian 车che 車che 项xiang 項xiang 连lian 連lian 芦lu 蘆lu
麦mai 麥mai 褚chu 娄lou 婁lou 窦dou 竇dou 戚qi 岑cen 景jing 党dang 黨dang 宫gong 宮gong 费fei 費fei 卜bu 冷leng 晏yan 席xi 卫wei 衛wei 米mi 柏bai 宗zong 瞿qu 桂gui 全quan 佟tong
应ying 應ying 臧zang 闵min 閔min 苟gou 邬wu 鄔wu 边bian 邊bian 卞bian 姬ji 师shi 師shi 和he 仇qiu 栾luan 欒luan 隋sui 商shang 刁diao 沙sha 荣rong 榮rong 巫wu 寇kou 桑sang 郎lang
甄zhen 丛cong 叢cong 仲zhong 虞yu 敖ao 巩gong 鞏gong 明ming 佘she 池chi 查zha 麻ma 苑yuan 迟chi 遲chi 邝kuang 鄺kuang 官guan 封feng 谈tan 談tan 匡kuang 鞠ju 惠hui 荆jing 荊jing
乐le 樂le 冀ji 郁yu 胥xu 南nan 班ban 储chu 儲chu 原yuan 栗li 燕yan 楚chu 鄢yan 劳lao 勞lao 谌chen 諶chen 奚xi 皮pi 粟su 冼xian 蔺lin 藺lin 楼lou 樓lou 盘pan 盤pan 满man 滿man
闻wen 聞wen 位wei 厉li 厲li 伊yi 仝tong 区ou 區ou 郜gao 海hai 阚kan 闞kan 花hua 权quan 權quan 强qiang 強qiang 帅shuai 帥shuai 屠tu 豆dou 朴piao 樸piao 盖gai 蓋gai 练lian 練lian
廉lian 禹yu 井jing 祖zu 漆qi 巴ba 丰feng 豐feng 支zhi 卿qing 国guo 國guo 狄di 平ping 计ji 計ji 索suo 宣xuan 晋jin 晉jin 相xiang 初chu 门men 門men 云yun 雲yun 容rong 敬jing
来lai 來lai 扈hu 晁chao 芮rui 都du 普pu 阙que 闕que 浦pu 戈ge 伏fu 鹿lu 薄bo 邸di 雍yong 辜gu 羊yang 阿a 乌wu 烏wu 母mu 裘qiu 亓qi 修xiu 邰tai 赫he 杭hang 况kuang 況kuang
那na 宿su 鲜xian 鮮xian 印yin 逯lu 隆long 茹ru 诸zhu 諸zhu 战zhan 戰zhan 慕mu 危wei 玉yu 银yin 銀yin 亢kang 嵇ji 公gong 哈ha 湛zhan 宾bin 賓bin 戎rong 勾gou 茅mao 利li 於yu
呼hu 居ju 揭jie 干gan 但dan 尉wei 冶ye 斯si 元yuan 束shu 檀tan 衣yi 信xin 展zhan 阴yin 陰yin 昝zan 智zhi 幸xing 奉feng 植zhi 衡heng 富fu 尧yao 堯yao 闭bi 閉bi 由you
`
const COMPOUND = `
欧阳ouyang 歐陽ouyang 司马sima 司馬sima 上官shangguan 诸葛zhuge 諸葛zhuge 东方dongfang 東方dongfang 皇甫huangfu 尉迟yuchi 尉遲yuchi 公孙gongsun 公孫gongsun 慕容murong 令狐linghu
司徒situ 夏侯xiahou 端木duanmu 长孙zhangsun 長孫zhangsun 宇文yuwen 轩辕xuanyuan 軒轅xuanyuan 独孤dugu 獨孤dugu 南宫nangong 南宮nangong 西门ximen 西門ximen 万俟moqi 萬俟moqi
澹台tantai 公冶gongye 宗政zongzheng 濮阳puyang 濮陽puyang 淳于chunyu 单于chanyu 單于chanyu 太叔taishu 申屠shentu 赫连helian 赫連helian 呼延huyan 闻人wenren 聞人wenren 钟离zhongli 鍾離zhongli
`
const table = text => new Map(text.trim().split(/\s+/).map(entry => { const at = entry.search(/[a-z]/); return [entry.slice(0, at), entry.slice(at)] }))
const single = table(SINGLE)
const compound = table(COMPOUND)
const HAN = /^[㐀-鿿豈-﫿]/

/**
 * The family name of a person written in Chinese characters ("张三", "欧阳修",
 * "张 三"), in pinyin; null for any other name and for a family name that is
 * not in the table.
 */
export function chineseFamilyName(name) {
  const text = String(name ?? '').replace(/[\s·•]/g, '')
  if (!HAN.test(text)) return null
  // A compound family name is followed by a given name: two characters alone are a single-character name and a given name.
  if (text.length >= 3 && compound.has(text.slice(0, 2))) return compound.get(text.slice(0, 2))
  return single.get(text[0]) ?? null
}
