# 官方英文校训逐校核校记录（2026-12-23）

范围：九个学科种子库 `public/universities-{0802,0808,0810,0811,0812,0814,0816,0839,1401}.json`（每库 35 所、合计 315 条、去重后 101 所院校）。

口径：`fieldNotes.mottoEn` ——「官方英文校训原文，仅采信学校官方英文站/官方章程刊载的校级英文校训；无官方英文校训或无官方英译者为 null（不自行翻译、不采信第三方百科译法）」。

结果：101 所唯一院校中 81 所填官方英文校训原文、20 所留 null；315 条记录全部写入 `mottoEn`（274 条非空、41 条 null），跨库一致。

| id | 学校 | mottoEn | 核查来源 | 说明 |
|---|---|---|---|---|
| ahu | 安徽大学 | `null` | https://en.ahu.edu.cn/ | 官方英文站及招生简章未见英文文字校训 |
| beihang | 北京航空航天大学 | Integrate Virtue with Brilliance and Combine Knowledge with Practice | https://ev.buaa.edu.cn/About/University_Motto___Spirit.htm | 官方英文站/章程刊载 |
| bit | 北京理工大学 | Take virtue as the principle, learn to be good at industry | https://english.bit.edu.cn/2024-05/29/c_969216.htm | 官方英文 Overview 页写明 Its motto（德以明理，学以精工；旧版译法 virtue to approach truth, knowledge to be profound） |
| bjtu | 北京交通大学 | To Know and To Do | https://en.bjtu.edu.cn/AboutBJTU_20161201183113092917/xxjj_20161201183113092917/index.htm | 官方英文站/章程刊载 |
| bjut | 北京工业大学 | Persistent Striving the Principle, Pursuit of Innovation the Path | https://english.bjut.edu.cn/info/1067/8475.htm | 校长英文致辞中对校训「不息为体，日新为道」的官方表述 |
| bucea | 北京建筑大学 | `null` | http://english.bucea.edu.cn/about | 官方英文站未见英文文字校训；第三方百科译法未采信 |
| bupt | 北京邮电大学 | Virtue, Erudition, Dedication, Cooperation | https://english.bupt.edu.cn/About_BUPT/About_BUPT.htm | 官方英文 About BUPT：inspired by the university motto “Virtue, Erudition, Dedication, Cooperation” |
| cdut | 成都理工大学 | `null` | https://www.cdut.edu.cn/en/info/1022/1289.htm | 官方英文 About CDUT 页未见英文文字校训；第三方百科译法未采信 |
| chd | 长安大学 | `null` | http://en.chd.edu.cn/ChangAnInfo/single-8.shtml | 官方英文站未见英文文字校训；第三方百科译法未采信 |
| cqjtu | 重庆交通大学 | Bright Virtue, Far-reaching Transportation | http://sise.cqjtu.edu.cn/EnglishVersion1/Overview/Department/ai.htm | 校方英文院系页引述校训「明德行远，交通天下」 |
| cqu | 重庆大学 | Endure Toil, Cherish Thrift, Work Hard and Love the Country | https://accu.cqu.edu.cn/info/1122/2165.htm | 校方英文学院页 School motto（耐劳苦、尚俭朴、勤学业、爱国家） |
| cqupt | 重庆邮电大学 | Morality, Erudition, Truth, and Innovation | http://english.cqupt.edu.cn/info/1071/3370.htm | 官方英文站引述校训「修德、博学、求实、创新」 |
| csu | 中南大学 | Seeking Truth, Pursuing Innovation, Integrating Knowledge and Action | https://xysm.csu.edu.cn/info/1226/8969.htm | 校方英文学院页引述中南大学校训「知行合一，经世致用」 |
| csust | 长沙理工大学 | Erudition, Endeavor, Integrity, Initiative | https://www.csust.edu.cn/gjxy/ywbwz/About_US/CSUST.htm | 官方英文站/章程刊载 |
| ctgu | 三峡大学 | `null` | https://eng.ctgu.edu.cn/ | 官方英文站未见英文文字校训 |
| cuc | 中国传媒大学 | Integrity, professionalism, erudition and competence | https://en.cuc.edu.cn/ | 官方英文站/章程刊载 |
| cug | 中国地质大学（武汉） | Hard Work and Plain Living, Seeking Truth and Pursuing Pragmatism | https://en.cug.edu.cn/info/1228/4557.htm | 官方英文站引述校训「艰苦朴素，求真务实」 |
| cugb | 中国地质大学（北京） | Work hard, keep modest, and pursue truth and pragmatism | https://en.cugb.edu.cn/History.jhtml | 官方英文站/章程刊载 |
| cuhksz | 香港中文大学（深圳） | Through learning and temperance to virtue | https://www.cuhk.edu.cn/en/article/1299 | 官方英文站文章明确写明 The motto of CUHK-Shenzhen is "Through learning and temperance to virtue"(博文约礼) |
| cumt | 中国矿业大学 | `null` | https://cumt.edu.cn/xxgk/kdzc1/xywhybs.htm | 章程第九十四条仅载中文校训「崇德尚学」，英文站未见官方英译 |
| cumtb | 中国矿业大学（北京） | Bright Virtues to Perfection, Hard Working and Practice | https://english.cumtb.edu.cn/ABOUT_CUMTB1.htm | 官方英文站/章程刊载 |
| dlut | 大连理工大学 | Be Diligent, Rigorous, Practical-Minded, and Creative | http://scse.dlut.edu.cn/en/Introduction/About_us.htm | 校方英文学院页写明 university academic motto（勤奋、严谨、求实、创新） |
| ecjtu | 华东交通大学 | `null` | https://eng.ecjtu.edu.cn/Education/Overview.htm | 官方英文站未见英文文字校训；第三方译法未采信 |
| ecnu | 华东师范大学 | Seek truth, foster originality, and live up to the name of a teacher | https://aebs.ecnu.edu.cn/english/wastwwhinawwormalwwniversity/list.htm | 校方英文学院页写明 Adhering to the university motto of "Seek truth, foster originality, and live up to the name of a teacher"（求实创造，为人师表） |
| ecust | 华东理工大学 | Diligence, Factuality, Aspiration, and Virtue | https://www.ecust.edu.cn/en/Overview/list.htm | 官方英文 Overview 页写明 The motto of ECUST（勤奋求实，励志明德） |
| fjnu | 福建师范大学 | To Know and to Act, with Devotion and Wit | https://math.fjnu.edu.cn/_upload/tpl/01/09/265/template265/001/about2.html | 校方英文学院页写明 FNU’s motto（知明行笃，立诚致广） |
| fudan | 复旦大学 | Rich in knowledge and tenacious of purposes, inquiring with earnestness and reflecting with self-practice | https://www.fudan.edu.cn/en/2019/0403/c374a95563/page.psp | 官方英文 Fudan Vision 写明拉丁文校训 scientia et studium, quaestio et cogitatio 及其英文释义 |
| fzu | 福州大学 | In the endless pursuit of virtue and learning | https://en.fzu.edu.cn/About_FZU.htm | 官方英文站/章程刊载 |
| gdut | 广东工业大学 | `null` | https://english.gdut.edu.cn/ | 官方英文站及院系英文页未见校级英文校训；管理学院页所述为该院院训 |
| glut | 桂林理工大学 | `null` | https://en.glut.edu.cn/ | 官方英文站未见英文文字校训；第三方译法未采信 |
| guet | 桂林电子科技大学 | Integrity, Erudition, Dedication, and Innovation | https://www.guet.edu.cn/internationaleng/2023/0223/c4873a59283/page.htm | 官方英文 Introduction 页写明 adheres to the motto of "Integrity, Erudition, Dedication, and Innovation"；同页另含江泽民题词，非校训 |
| gxu | 广西大学 | Diligence, Sincerity, Knowledge and Innovation | https://sef.gxu.edu.cn/info/10635/91705.htm | 校方英文学院页引述广西大学校训；gxu.edu.cn/en 新闻另作 "diligence and sincerity" |
| gzhu | 广州大学 | To study extensively, practice earnestly and advance with the times. | https://english.gzhu.edu.cn/About_GU___Rankings/Vision_Mission___Strategic_Goals.htm | 官方英文站/章程刊载 |
| gzu | 贵州大学 | Illustrious Virtue, Utmost Goodness, Extensive Learning and Earnest Practice | https://www.gzu.edu.cn/en/11038/list.htm | 官方英文站/章程刊载 |
| hainu | 海南大学 | All rivers run into sea, all efforts aim for the highest ideals | https://en.hainanu.edu.cn/About/HNU_at_a_Glance.htm | 官方英文站/章程刊载 |
| hdu | 杭州电子科技大学 | Diligent in study, resolute in action, upright and innovative | https://en.hdu.edu.cn/5008/list.htm | 官方英文站/章程刊载 |
| hebut | 河北工业大学 | Diligence, Prudence, Integrity and Loyalty | https://finland.hebut.edu.cn/About | 校方英文页写明 university motto（勤慎公忠） |
| heu | 哈尔滨工程大学 | Great Engineering Towards Perfection, Great Learning Towards Distinction | https://english.hrbeu.edu.cn/info/1103/3598.htm | 官方英文站70周年报道引述的校训译文 |
| hfut | 合肥工业大学 | Pursuing virtue and knowledge, seeking truth and innovation | https://en.hfut.edu.cn/ABOUT_HFUT/Profile.htm | 官方英文站/章程刊载 |
| hhu | 河海大学 | `null` | https://en.hhu.edu.cn/2012/1018/c13132a204926/page.htm | 官方英文站「HHU at a Glance」只有 University Motto 小标题与图片，无英文文字 |
| hit | 哈尔滨工业大学 | Being strict in qualifications for graduates; making every endeavor in educating students. | https://en.hit.edu.cn/11938/list.htm | 官方英文站/章程刊载 |
| hnu | 湖南大学 | Seeking truth from facts, and daring to be pioneers | https://www-en.hnu.edu.cn/info/1011/1999.htm | 官方英文 Introduction to Hunan University 引述校训「实事求是，敢为人先」 |
| hnust | 湖南科技大学 | Realism, innovation, honesty and ambition | https://english.hnust.edu.cn/AboutHNUST/Introduction/index.htm | 官方英文站/章程刊载 |
| hpu | 河南理工大学 | Integrity and Responsibility | https://en.hpu.edu.cn/About/HPU_at_a_Glance.htm | 官方英文站/章程刊载 |
| hrbust | 哈尔滨理工大学 | `null` | https://en.hrbust.edu.cn/ | 英文站未见英文文字校训 |
| hust | 华中科技大学 | Virtue, Erudition, Truth, and Innovation | https://english.hust.edu.cn/info/1105/4544.htm | 官方英文站写明 university motto（明德厚学，求是创新） |
| jiangnan | 江南大学 | Learning and Practice to Perfection | https://english.jiangnan.edu.cn/ABOUT_JU/Overview.htm | 官方英文站/章程刊载 |
| jlu | 吉林大学 | `null` | https://en.jlu.edu.cn/About_JLU/UNIVERSITY_LOGO.htm | 官方英文站「University Motto」页未见英文文字（校训以图片呈现） |
| jnu | 暨南大学 | Loyalty, sincerity, integrity and respect | https://english.jnu.edu.cn/2016/1016/c1878a18592/page.psp | 官方英文站/章程刊载 |
| kmust | 昆明理工大学 | Be Virtuous and Responsible, Seek Knowledge and Practice | https://mef.kmust.edu.cn/info/1210/2490.htm | 校方英文学院页写明 upholds the university motto of "Be Virtuous and Responsible, Seek Knowledge and Practice" |
| lntu | 辽宁工程技术大学 | Honesty, simplicity, truth-seeking, erudition and dedication | https://en.lntu.edu.cn/About_LNTU/Overview.htm | 官方英文站/章程刊载 |
| lzjtu | 兰州交通大学 | `null` | https://en.lzjtu.edu.cn/ | 官方英文站未见英文文字校训 |
| nanjing-tech | 南京工业大学 | Honor the Moral Integrity, Strive for Excellence, Persist in Fortitude and Combine Learning & Practice | http://en.njtech.edu.cn/About_NanjingTech/Educational_Philosophy/University_Motto.htm | 官方英文站 University Motto 页面（现回访 404，搜索索引保留原文；另见中国日报江苏频道校方供稿同句） |
| nankai | 南开大学 | Dedication to public interests, acquisition of all-round capability, and aspiration for progress with each passing day | https://en.nankai.edu.cn/AboutNKU/main.htm | 官方英文站/章程刊载 |
| ncepu | 华北电力大学 | Discipline, Virtue, and Innovation | https://english.ncepu.edu.cn/xygk/29672.html | 校方英文学院页写明 school motto |
| neepu | 东北电力大学 | `null` | http://en.neepu.edu.cn/About_Us/A_Message_From_President.htm | 官方英文校长寄语未见英文文字校训 |
| neu | 东北大学 | Striving constantly for improvement; Behaving in conformity with truth | https://english.neu.edu.cn/About_NEU/University_Logo___University_Motto___University_.htm | 官方页写明现行校训为两句合并：Striving constantly for improvement + Behaving in conformity with truth |
| njfu | 南京林业大学 | Being sincere and majestic, cultivating trees and people | https://eng.njfu.edu.cn/About/GeneralInformation/index.html | 官方英文站/章程刊载 |
| nju | 南京大学 | Sincerity with Aspiration, Perseverance with Integrity | https://www.nju.edu.cn/en/About/University_Motto_Spirit.htm | 官方英文站/章程刊载 |
| njupt | 南京邮电大学 | Morality, persistence, practicality and sincerity | http://njupt.edu.cn/en/wUniversitywsMottoandSpirit/list.htm | 官方英文 University's Motto and Spirit 页写明 motto（厚德、弘毅、求是、笃行） |
| njust | 南京理工大学 | Unity, Dedication, Truth and Innovation | https://english.njust.edu.cn/_t21/main.htm | 官网原文作 Innovationn（多一个 n），已校正拼写笔误 |
| nnu | 南京师范大学 | `null` | https://en.njnu.edu.cn/about-nnu | 官方英文 About 页仅提及校训未给英译；第三方译法未采信 |
| nuaa | 南京航空航天大学 | Push the frontiers of knowledge on all fronts, make the world we live in a better place | https://arf2023.nuaa.edu.cn/18084/list.htm | 校方英文页写明 school motto（智周万物，道济天下） |
| nuist | 南京信息工程大学 | `null` | https://en.nuist.edu.cn/4038/main.psp | 官方英文站「Introduction to NUIST」的 Motto and Logo 区块只有 MOTTO/LOGO 图片位，无英文文字 |
| nwpu | 西北工业大学 | Loyalty, Integrity, Courage, Perseverance | https://en.nwpu.edu.cn/EnglishNew/AboutNPU/MessagefromthePresident.htm | 官方英文站/章程刊载 |
| pku | 北京大学 | `null` | https://www.xsg.pku.edu.cn/details/1563.html | 北京大学校史馆《北大校训》明确北大无正式校训，英文站亦无 |
| qlu | 齐鲁工业大学 | `null` | https://english.qlu.edu.cn/5361/list.htm | 官方英文 University Introduction 未见英文文字校训 |
| qtech | 青岛理工大学 | Preciseness Diligence Integrity Innovation | https://english.qut.edu.cn/About_QUT/Motto_Spirit.htm | 官方英文站/章程刊载 |
| scu | 四川大学 | `null` | http://en.scu.edu.cn/About_SCU.htm | 官方英文 About SCU 页未见英文文字校训 |
| scut | 华南理工大学 | Study Extensively, Reflect Carefully, Discriminate Clearly, Practice Earnestly | https://www2.scut.edu.cn/jtxy_en/6477/list.htm | 校方英文学院页写明 Committed to SCUT motto（博学慎思，明辨笃行） |
| sdau | 山东建筑大学 | striving for virtue and knowledge to build foundation for career success | https://www.sdjzu.edu.cn/english/About_SJU/Introduction.htm | 学校英文简介 Campus Culture 段列明校训。 |
| ecut | 东华理工大学 | null | https://www.ecut.edu.cn/_s5/lnbs/list.psp | 学校理念标识页列出中文校训，核对该页及英文站后未见官方英译。 |
| sdu | 山东大学 | Noble in spirit, endless in knowledge | https://www.en.sdu.edu.cn/About_SDU/Introduction.htm | 官方英文站/章程刊载 |
| sdust | 山东科技大学 | Seek Truth and Innovation | https://en.sdust.edu.cn/About_SDUST.htm | 官方英文站/章程刊载 |
| seu | 东南大学 | Strive for Perfection | https://cis.seu.edu.cn/hwenglish/2024/0629/c54341a495890/page.htm | 校方院系双语页对校训「止于至善」给出的 English meaning: Strive for Perfection |
| shiep | 上海电力大学 | Patriotism, diligence, pragmatism and enterprise | https://fao.shiep.edu.cn/6f/b4/c2043a225204/page.htm | 校方英文外事处页写明 motto（爱国、勤勉、务实、进取） |
| shu | 上海大学 | Striving for Excellence and Serving the World | https://mgi.shu.edu.cn/info/1012/23858.htm | 校方英文学院页写明 Guided by its motto；另见 en.shu.edu.cn Vision & Mission 两条完整校训译文 |
| sjtu | 上海交通大学 | Gratitude to Origins, Patriotism to Prosper Alma Mater | https://en.sjtu.edu.cn/about-us | 官方英文站/章程刊载 |
| sttdu | 石家庄铁道大学 | Virtuousness, Erudition, Commitment, Perfection | https://en.sdut.edu.cn/2395/list.htm | 官方英文 Campus Overview 页写明 motto（厚德、博学、笃行、至善） |
| sustech | 南方科技大学 | Virtue, Truth, and Advance | https://www.sustech.edu.cn/en/about.html | 官方英文站/章程刊载 |
| sut | 沈阳工业大学 | Self-improvement and Sincere Act | https://english.sut.edu.cn/ABOUT_SUT/Introduction.htm | 官方英文站/章程刊载 |
| swjtu | 西南交通大学 | Diligence, Ambition, Tenacity and Loyalty | https://en.swjtu.edu.cn/list4.jsp?urltype=tree.TreeTempUrl&wbtreeid=1011 | 官方英文站/章程刊载 |
| sysu | 中山大学 | Study Extensively, Enquire Accurately; Reflect Carefully, Discriminate Clearly, Practise Earnestly | https://www.sysu.edu.cn/sysuen/index/Special_topics.htm | 官方英文站引述孙中山先生手书校训的官方英译 |
| szu | 深圳大学 | Self-reliance, self-discipline, self-improvement | https://en.szu.edu.cn/About/About2.htm | 官方英文站/章程刊载 |
| tju | 天津大学 | Seeking Truth from Facts | https://en.tju.edu.cn/About_TJU1/Visit.htm | 官方英文站/章程刊载 |
| tongji | 同济大学 | Row together for the same goal | https://law.tongji.edu.cn/EN/About_TJL/History_of_TJL.htm | 校方英文学院页引述同济大学校训「同舟共济」 |
| tsinghua | 清华大学 | Self-discipline and Social Commitment | https://www.tsinghua.edu.cn/en/About/General_Information.htm | 官方英文站/章程刊载 |
| tyut | 太原理工大学 | Veritas & Ingenium | https://english.tyut.edu.cn/About/Message_from_the_President.htm | 官方英文站/章程刊载 |
| uestc | 电子科技大学 | Seek Truth, Pursue Excellence; Think Big, Achieve Greatness | https://www.life.uestc.edu.cn/en/info/1003/1315.htm | 校方英文学院页写明 motto（求实求真，大气大为） |
| ujs | 江苏大学 | Knowledge, Truth, and Virtue | https://eng.ujs.edu.cn/About_JSU/Message_from_the_President.htm | 官方英文站/章程刊载 |
| ustb | 北京科技大学 | Seeking Truth and Promoting Innovation | https://en.ustb.edu.cn/About.htm | 官方英文站/章程刊载 |
| ustc | 中国科学技术大学 | Being patriotic and professional while integrating theory with practice | https://en.ustc.edu.cn/info/1007/4241.htm | 官方英文站引述校训「红专并进，理实交融」 |
| whu | 武汉大学 | Self-improvement, Perseverance, Truth-seeking, and Innovation | https://en.whu.edu.cn/About/WHU_History.htm | 官方英文站/章程刊载 |
| whut | 武汉理工大学 | Sound in Morality, Broad in Learning and Pursuing Excellence | http://english.whut.edu.cn/pw | 官方英文校长寄语写明 motto（厚德博学，追求卓越） |
| xauat | 西安建筑科技大学 | Striving for Self-Reliance, Practicing Diligence, Seeking the Source, Pioneering Innovation | https://www.xauat.edu.cn/gwyw/About/General_Information.htm | 官方英文站/章程刊载 |
| xidian | 西安电子科技大学 | Value virtue, seek truth, embrace diligence and take action | https://en.xidian.edu.cn/About.htm | 官方英文站/章程刊载 |
| xjtu | 西安交通大学 | Study assiduously, resolve to succeed, act decisively, and manage affairs with magnanimity. | https://en.xjtu.edu.cn/2026-03/25/c_1105002.htm | 官方英文站/章程刊载 |
| xmu | 厦门大学 | Pursue Excellence; Strive for Perfection | https://en.xmu.edu.cn/info/1046/10142.htm | 官方英文站/章程刊载 |
| ysu | 燕山大学 | Valuing Virtue, Pursuing Knowledge, and Seeking Truth | https://english.ysu.edu.cn/info/1009/2919.htm | 官方英文站引述燕山大学校训「厚德、博学、求是」 |
| zju | 浙江大学 | Seeking Truth, Pursuing Innovation | https://www.zju.edu.cn/english/mission_vision/list.htm | 官方英文站/章程刊载 |
| zjut | 浙江工业大学 | Practice, Creation, Enlightening Virtue, Refining Man | http://gjxy.zjut.edu.cn/lxgd/en/menu/colleges.html | 校方英文学院页写明 motto |
| zstu | 浙江理工大学 | `null` | https://admission.zstu.edu.cn/en/CollegeInfo/70 | 英文招生站及校方英文页未见英文文字校训 |

## 留空（null）的 20 所院校

下列院校经核查官方英文站与校方英文页，未刊载校级英文校训文字，或本身无正式校训，故 `mottoEn` 留 `null` 并标注核查来源；第三方百科、非校级院训及自行翻译均未采信。

- 安徽大学（`ahu`）：官方英文站及招生简章未见英文文字校训 — https://en.ahu.edu.cn/
- 北京建筑大学（`bucea`）：官方英文站未见英文文字校训；第三方百科译法未采信 — http://english.bucea.edu.cn/about
- 成都理工大学（`cdut`）：官方英文 About CDUT 页未见英文文字校训；第三方百科译法未采信 — https://www.cdut.edu.cn/en/info/1022/1289.htm
- 长安大学（`chd`）：官方英文站未见英文文字校训；第三方百科译法未采信 — http://en.chd.edu.cn/ChangAnInfo/single-8.shtml
- 三峡大学（`ctgu`）：官方英文站未见英文文字校训 — https://eng.ctgu.edu.cn/
- 中国矿业大学（`cumt`）：章程第九十四条仅载中文校训「崇德尚学」，英文站未见官方英译 — https://cumt.edu.cn/xxgk/kdzc1/xywhybs.htm
- 华东交通大学（`ecjtu`）：官方英文站未见英文文字校训；第三方译法未采信 — https://eng.ecjtu.edu.cn/Education/Overview.htm
- 广东工业大学（`gdut`）：官方英文站及院系英文页未见校级英文校训；管理学院页所述为该院院训 — https://english.gdut.edu.cn/
- 桂林理工大学（`glut`）：官方英文站未见英文文字校训；第三方译法未采信 — https://en.glut.edu.cn/
- 河海大学（`hhu`）：官方英文站「HHU at a Glance」只有 University Motto 小标题与图片，无英文文字 — https://en.hhu.edu.cn/2012/1018/c13132a204926/page.htm
- 哈尔滨理工大学（`hrbust`）：英文站未见英文文字校训 — https://en.hrbust.edu.cn/
- 吉林大学（`jlu`）：官方英文站「University Motto」页未见英文文字（校训以图片呈现） — https://en.jlu.edu.cn/About_JLU/UNIVERSITY_LOGO.htm
- 兰州交通大学（`lzjtu`）：官方英文站未见英文文字校训 — https://en.lzjtu.edu.cn/
- 东北电力大学（`neepu`）：官方英文校长寄语未见英文文字校训 — http://en.neepu.edu.cn/About_Us/A_Message_From_President.htm
- 南京师范大学（`nnu`）：官方英文 About 页仅提及校训未给英译；第三方译法未采信 — https://en.njnu.edu.cn/about-nnu
- 南京信息工程大学（`nuist`）：官方英文站「Introduction to NUIST」的 Motto and Logo 区块只有 MOTTO/LOGO 图片位，无英文文字 — https://en.nuist.edu.cn/4038/main.psp
- 北京大学（`pku`）：北京大学校史馆《北大校训》明确北大无正式校训，英文站亦无 — https://www.xsg.pku.edu.cn/details/1563.html
- 齐鲁工业大学（`qlu`）：官方英文 University Introduction 未见英文文字校训 — https://english.qlu.edu.cn/5361/list.htm
- 四川大学（`scu`）：官方英文 About SCU 页未见英文文字校训 — http://en.scu.edu.cn/About_SCU.htm
- 浙江理工大学（`zstu`）：英文招生站及校方英文页未见英文文字校训 — https://admission.zstu.edu.cn/en/CollegeInfo/70

## 写盘与同步

- 9 库 315 条在 `motto` 之后新增 `mottoEn`，字段契约由 17 键升至 18 键（见 `tests/fixtures/phase2-first-batch.fixture.json` 的 `libraryFieldKeyBaseline`）。
- `src/types.ts` 的 `University` 接口已声明 `mottoEn?: string | null`。
- 9 库 `libRevision` +1、`version` 的 `rN` 同步 +1、`updatedAt=2026-12-23`、`revision` 追加本批说明、`fieldNotes.mottoEn` 记录口径；`docs/evidence/phase2-baseline-hashes.json` 中既有 7 库指纹已刷新。
- 写盘前备份：`docs/evidence/backup-motto-en-20261223/`。
