# Miraleaf 对话订阅与学科来源指南

## 从一句话到定时订阅

1. 在「订阅」里输入“我想要世界模型相关的内容”，点击「生成方案」。已有订阅时点「新建订阅」。
2. Agent 用一两句话说明研究重点。方案卡显示主题、频率、时区、篇数、来源、下次扫描时间和用量估计。需求有歧义时可先追问。
3. 继续说“只关心能根据动作预测环境变化的工作，排除单纯的视频美化，每周五上午九点给我五篇”。检查更新后的方案，可撤销上次调整。展开「查看来源更新时间与详细设置」可核对研究目标、分层子方向、检索词、证据条件及来源时间。
4. 点「确认订阅」才会保存并立即检索首期。关闭未确认的草稿不会启动任务。已有订阅的「确认修改」只更新后续扫描。订阅保存在个人账户中，入库时只把所选条目的元数据写入有权限的文献库。

### 模型参与哪些环节

- **制定计划**。使用服务端已配置的模型。生成或修改方案会发送最新草稿、本轮输入和最近六轮的对话片段。不会因为输入一句话而自动启动检索。
- **筛选候选**。新建 Agent 方案默认开启语义筛选，可在详细设置中关闭。检索短语发给选中的学术来源，负责找出候选。按日期、已读历史和显式过滤条件筛选后，各来源轮流提供候选，同时纳入题名和摘要未逐字命中短语的工作。Agent 按研究意图判断贡献及证据，允许全部落选。推荐理由附原文片段，服务端核对出处。模型请求失败时该期会提示重试，不自动替换成关键词推荐。
- **解读入选摘要**。可独立开启。模型提炼方法、结果、局限等，每项解读须附可核对的摘要原文。模型调用均计入 AI 用量，避免在对话中提供隐私信息或密钥。

### 每次扫描的内部步骤

1. **按问题组织检索**。Agent 把目标拆分成需要验证的能力或命题，每个子方向有独立检索词和纳入条件。A 层是核心问题，B 层只纳入对核心目标有迁移价值的方法。C 层只在指定的本地星期复核近七天，默认周一。每周只运行一次时，外围复核与扫描日一致。观察名单仅作为识别线索，不给机构或作者加分。
2. **记录实际覆盖面**。主线与子方向轮换取词，每组最多八个短语，每期最多三组。记录实际发出的检索组和各来源截断、错误、日期缺失信息。对计划选中的至多五个 arXiv 分类分别读取 [new 页面](https://arxiv.org/list/cs.CV/new)，保留页面日期、按美东公告周期估计的日期和采集时刻。异常或无法读取时暂停补旧，不能断言没有新批次。
3. **先去重后筛选**。按近期窗口优先，候选不足时再检查已取回的近 30、90 天记录及允许的首期扩展范围，不突破手工设置。默认目标是 60 条独立候选。每批最多 30 条，发送标题、类型、日期和每条最多 2,000 字符的摘要片段。旧版未生成详细研究范围的语义订阅沿用 48 条、每条 750 字符。检索数量、实际筛选数量和最终入选数量分开计算，不用旧文补空缺。后续批次失败时保留已核验的批次，标注筛选不完整。
4. **增量追新**。在同一订阅内记录每个成功批次的全部候选，包含未推荐的工作。记录关联标识的哈希、版本和最多 2,000 字符的摘要片段，删除订阅时一起删除。首期上限之外的老论文只做基线。后续不重新筛选、不回填。超出单期上限的新增留待下一次仍可检索时处理。旧版本订阅没有完整筛选记录，按来源上次成功的时间边界跳过旧批次。换研究方向建议新建订阅。arXiv 修订先比较上次摘要，排除格式调整、勘误和发布计划，再要求模型引用新事实。仅正文变化或延迟收录可能漏检。
5. **记录证据与空缺**。每项绑定本期有效的主题和研究目标，推荐判断附原文片段。研究指标、方法、优势、局限、训练与推理资源、开放情况分别校对引文。没有对应原文时标出缺口。仅查询摘要明确关联的公开 GitHub 仓库，最多 12 个，记录本轮可获得的星标、分叉、许可证标识和采集时间。不同平台热度不相加。参见 [GitHub 仓库接口](https://docs.github.com/en/rest/repos/repos#get-a-repository)。
6. **查看结果**。简报里的「检索记录」可查来源批次、时间窗口、主题分布和候选缺口。单篇「查看核验记录」可核对证据、版本变化和未获得的字段。现有 Top 5 只展示实际入选中的前五项。

### 论文核心图

推送列表显示缩略图，打开论文即可看到大图。点击图片可以放大、切换实际大小，按 Esc 关闭。「展开图注」显示原文图注，「定位原图」打开来源中的对应插图或 PDF 页。往期简报首次打开时可自动补图，不触发重新扫描或模型调用。

- 只为入选论文取图。按标题词、图号和图注优先选方法总览、系统架构或流程图，降低附录和消融图的优先级。排序是启发式的，不保证选中作者最重视的图。
- arXiv 必须是推送时的同一版本。遇到多面板、内嵌 SVG 或 HTML 无可用图时，会尝试从对应的公开 PDF 前六页选取页首有明确图注的区域。按 PDF 自身图注定位。PDF 限 20 MiB，只在本次处理期间使用，尽量复用核验已取得的文件。
- 其他论文有 PMCID 时使用 PubMed Central。只有 DOI 或 PMID 时先用公开标识符查询 PMC ID Converter，匹配后只取同一存档的配图。不抓取任意项目链接、用户上传的 PDF 或未知出版站点。找不到可靠配图会保留原文入口。
- 配图使用网络和本地处理，不消耗 AI token。Docker 含 Poppler。其他部署可安装 Poppler 的 pdftotext 和 pdftoppm 支持组合图。默认安装的可选依赖 sharp 用于生成 WebP 预览与缩略图。它们与私有推送关联，删除订阅时一起移除，不写入共享文献库。没有 sharp 时只显示来源提供的可用单图。

### 官网、负责人和会议核验

带研究计划的语义订阅只对入选项做补核。打开「查看核验记录」可查证据、复核时间和读取失败的来源。核验本身不消耗模型 token，不会写入外部文档。

- arXiv 按本期版本读取公开论文首页，最多 20 MiB。服务端可安装 Poppler 的 `pdftotext`，缺失或提取失败时尝试同版本 HTML。只提取能与作者、明确角色或脚注相符的姓名。通讯作者与项目负责人分列。
- 论文署名单位与已配置的公司官网交叉比对。仅出现品牌不能证明该公司发布了项目。职务按姓名、机构和明确职位核对，注明来自机构名录或个人自述。仅覆盖已接入的站点，缺失或不明确均留空，不以作者顺序推断。
- 通过 Crossref 按题名核查出版方登记的会议论文集 DOI，并检查适用的官方录用名单。预印本、投稿说明、同名异作及 Workshop 均不算主会录用。未确认不代表拒稿。
- 部署者可用 `MIRALEAF_SUBSCRIPTION_SITES` 增补可信 HTTPS 来源。值是 JSON 数组，例如 `[{"kind":"directory","name":"Paper Bay","url":"https://bay.example.org/team"}]`。支持 company（可选 brand）、directory、profile、accepted（可选 field 限定 arXiv 分类）。name 对应署名单位或会议名称。只配置直接可读的官方网页，个人自述页需能核实作者身份。录用表按行或列表项匹配。模型和用户提供的网址不参与自动抓取。

### 估算用量

每期筛选上限可选 15、30 或 60 篇。用量卡把首期与后续分开，后续默认按每期新增 5 篇、解读 1 篇试算，可自行输入。新论文数包含通过本地变化检测的修订。月估算按订阅所在时区的完整日历月计次，不含首期和计划对话。比例分母是套餐的月度总额度，不含临时加量包。自托管可自填参考额度。试算不会保存、扣费或发起模型请求。

筛选按批次提示、候选篇数及模型输出权重估算。额外论文指标引文是同一调用的可选输出，关闭后仍需推荐原文。运行后按模型回执记录未缓存输入、缓存输入、输出和加权总量。按压缩 JSON 中 facts 字段所占字节比例分摊输出消耗，无法直接测得单字段用量。引文金额已从基础筛选中扣除。摘要解读单独计量。官网、负责人履历、论文首页、仓库和会议只记录实际网络请求，不计模型 token。来源或回执异常会单独提示。

没有配置模型时，界面标明「本地规则」。可识别常见中英文主题词、来源、时间与篇数，如“每周五 09:30，优先真机实验，最多 5 篇”。专业术语建议直接写英文。本地模式要求题名或摘要命中检索短语，不能理解任意语义。两种模式下，手工填写的「必须包含其一」和「排除词」都是硬性过滤条件。配置方式见 [自行部署](SELF_HOSTING.md)。

## 自动检索的六种来源

| 来源与官方说明 | 检索方式 | 日期解释与盲区 |
|---|---|---|
| [arXiv](https://info.arxiv.org/help/api/user-manual.html) · [学科分类](https://arxiv.org/category_taxonomy) | 按短语检索，按最后更新时间取前 100 条。重点覆盖数学、物理、计算机、统计等预印本。 | 首次提交、版本修改与接口时刻分开。按[美东公告周期](https://info.arxiv.org/help/availability.html)估算本机可查时间，假期可能变化。预印本不自动视为录用。 |
| [Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/rest-api-filters/) | 检索题名与发表日期，单次 80 条。依赖出版方提交的 DOI 元数据，可包含期刊、会议、图书章节、报告等。 | 采用作品日期，索引时间只反映该批元数据。缺少摘要时主题判断较弱。大结果集按近期和历史窗口补查。 |
| [OpenAlex](https://help.openalex.org/data/works/dates/) | 题名及摘要，排除标记撤稿的记录，单次 60 条。适合跨学科、专著、章节、无 DOI 记录。 | 采用来源提供的发表日，排除精度明确为年或月的记录。来源有时用登记日代替缺失的网络发表日，需核对原文。[匿名额度按网络共享](https://help.openalex.org/api/authentication/)，可能限流。 |
| [PubMed](https://pubmed.ncbi.nlm.nih.gov/help/) · [经 Europe PMC](https://www.ebi.ac.uk/training/online/courses/embl-ebi-programmatically/europe-pmc-programmatically/) | 限定 SRC:MED，检索题名与摘要，单次 40 条，保留 PMID、出版物类型和原站入口，排除标为撤稿的条目。 | 按返回的首次发表日筛选，首次收录日另列。未覆盖 Europe PMC 所有预印本和全文库。不能据此判断试验是否完成或干预是否有效。 |
| [ERIC](https://eric.ed.gov/api/) · [研究者示例](https://eric.ed.gov/pdf/Using_ERIC_API_for_Research_Topics.pdf) | 按教育主题题名和发表区间取前 60 条，可包含研究报告和期刊，链接到 ERIC 记录。 | 实测有缺失月或日的记录，无法确定哪天发表时跳过。建议同时使用其他索引来降低漏检。 |
| [DataCite](https://support.datacite.org/docs/api-queries) · [日期语义](https://support.datacite.org/docs/what-is-the-difference-between-the-created-and-registered-date-in-the-datacite-rest-api) | 只查 Dataset，按题名和 DOI 注册范围取 60 条，入库附 Dataset 标记。 | 再用 Issued 或 published 校验实际发布日期，避免旧数据新注册被当成新成果。提前注册、晚更新和仅有年份的数据可能遗漏。 |

一个入口失败时保留其他来源的成功结果，并暂停用历史论文补位。记录里标注截断、失败和无法核实的日期。收录时间只针对本批结果，不代表数据库全站刷新时刻。多来源按 DOI、arXiv ID、PMID、链接、明确标记的项目仓库及标准化长标题去重。不同题名、不同标识符的工作论文与正式版仍可能需要人工比对。

## 14 个门类的来源选择建议

2026 年 12 月 15 日核查。以下按[教育部《研究生教育学科专业目录（2022 年）》](https://fx.xwapp.moe.gov.cn/article/202209/63214de5f858056a22552341.html)的 14 个门类整理，可用于核对 Agent 的方案。频率和窗口为建议值，具体按对话结果执行。

“补查”链接用于人工核对。它们不接收定时请求，不代表 Miraleaf 能读取付费库或限制访问的全文。需要引用时可将公开的 DOI、页面链接或有权使用的 PDF 放进文献库的「批量收集」。

| 门类 | 自动检索的选择与推荐节奏 | 补查材料与入选判断 |
|---|---|---|
| 哲学 | Crossref 与 OpenAlex，每周五看近 21 天。伦理、心灵哲学和认识论可继续按人物或命题收窄。 | [PhilPapers](https://philpapers.org/help/whatyoucando.html) 补查分支主题，[DOAB](https://www.doabooks.org/) 找开放专著。区分概念分析、反例、反驳和书评，追溯论证所依赖的版本。 |
| 经济学 | 双索引追踪刊本，金融量化可加 arXiv。周一看近 14 天。 | [RePEc NEP](https://ideas.repec.org/n/) 补工作论文，[WDI](https://datatopics.worldbank.org/world-development-indicators/user-guide.html) 对统计口径，参照 [AEA 数据与代码政策](https://www.aeaweb.org/journals/data/data-code-policy) 检查可复核性。识别假设、政策期和稳健性比作者热度更重要。 |
| 法学 | 比较法每周看近 21 天，政治学、社会学和人类学看近 14 天。用法域、制度和争议类型限定双索引。 | [国家法律法规数据库](https://flk.npc.gov.cn/) 和 [CourtListener](https://www.courtlistener.com/) 分别核验对应法域的原文。国际组织材料查[联合国数字图书馆](https://digitallibrary.un.org/)，调查数据查 [ICPSR](https://www.icpsr.umich.edu/sites/ICPSR/find-data)。论文发布日期不代表法规生效日。 |
| 教育学 | ERIC 配合 OpenAlex、Crossref。心理、体育另选 PubMed。每周一次看近 14 天。 | 参照 [WWC 手册](https://ies.ed.gov/ncee/wwc/Handbooks) 核对分组、基线、流失和测量。[APA PsycInfo](https://www.apa.org/pubs/databases/psycinfo/coverage.html) 补查心理研究，注明量表与学段。 |
| 文学 | 双索引覆盖语言学、翻译、文学与传播。媒介更新可看 14 天，文本批评放宽到 30 天。 | 补查[国家哲学社会科学文献中心](https://www.ncpssd.cn/)和 [ACL Anthology](https://aclanthology.org/)。保留语种、语料、原典和译本，留意同题不同版本。 |
| 历史学 | 每周三看近 30 天。社会史追踪档案研究论文，考古增加 DataCite。 | [档案目录](https://www.archives.gov/research/catalog/help/using) 和 [Europeana](https://www.europeana.eu/en/collections) 补查原件。按[档案引用规范](https://www.archives.gov/legislative/research/citation.html)记录馆藏、案卷和位置，区分材料年代、数字化日与论文首发。 |
| 理学 | 数理统计、物理和天文工作日看近 7 天，生命科学加入 PubMed，地学和生态同时看数据发布。 | 数学看 [zbMATH](https://zbmath.org/)，高能物理看 [INSPIRE](https://help.inspirehep.net/knowledge-base/inspire-paper-search/)，天文看 [ADS](https://ui.adsabs.harvard.edu/about/)，化学补 [ChemRxiv](https://chemrxiv.org/)，地学查 [NASA Earthdata](https://search.earthdata.nasa.gov/)。分别核查证明、误差、观测条件与数据版本。 |
| 工学 | 计算机工作日看近 7 天，通信、制造、土木、材料和环境每周看近 14 天。 | [dblp](https://dblp.org/faq/What%2Bis%2Bthe%2Bscope%2Bof%2Bdblp.html)、[CVF](https://openaccess.thecvf.com/) 和 [IEEE Xplore](https://developer.ieee.org/docs/read/Home) 补核会刊。分开报告仿真、实验室和部署环境，注明基准、成本和开源范围。 |
| 农学 | 作物与林业用双索引及 DataCite，动物与食品研究加入 PubMed。每周回看 14 至 21 天。 | [FAO AGRIS](https://www.fao.org/agris/about) 补查农业出版物，结合地区性报告。核对生长季、多地点验证、物种和气候带，不能用发表日代替试验季。 |
| 医学 | 临床和药学每天看近 7 天，公共卫生、护理每周看近 14 天。影像类可补 arXiv，独立识别预印本。 | 对照 [ClinicalTrials.gov 研究记录](https://www.clinicaltrials.gov/study-basics/how-to-read-study-record)、[Cochrane 证据](https://www.cochrane.org/evidence)和 [CONSORT](https://www.equator-network.org/reporting-guidelines/consort/)。查主要结局、失访与不良事件。不能把摘要推送当成临床决策依据。 |
| 军事学 | 提供军事史与和平研究入口。双索引每周看近 30 天。 | 补查[联合国公开文件](https://digitallibrary.un.org/collection/Documents%20and%20Publications?ln=en)及公共档案目录，区分决议原文、历史叙述和回忆录，核实文号、授权与时期。 |
| 管理学 | 管理实证走双索引，运筹另选 arXiv，信息管理周五回顾近 21 天。 | [INFORMS](https://www.informs.org/Publications/) 补查运筹与管理会刊，核对理论约束、真实成本与算例。组织研究关注企业和个体的分析层级。 |
| 艺术学 | 美术、设计、音乐、戏剧与电影每周回顾近 30 天。双索引侧重研究论文和书目。 | 用 [Cooper Hewitt](https://collection.cooperhewitt.org/)、[美国国会图书馆](https://www.loc.gov/collections/)和 Europeana 核对作品编号、演出版本、图像来源及使用权。 |
| 交叉学科 | 世界模型走预印本和会议渠道，数字人文和气候追踪数据集，人机交互加入社会研究方法。 | [PANGAEA](https://www.pangaea.de/about/index.php) 核验地学数据，[OSF](https://help.osf.io/article/686-preprint-services) 查预印本。先确认要判断的是模型能力、数据质量还是人的使用体验，再确定检索范围。 |

## 推荐与复核

首期默认近三个月，材料不足且覆盖允许时扩至半年，之后收窄至一个月。满三期有入选结果或读过十篇后，以近期成果为主。非首期只要有合格新成果，就不补旧文。没有合适结果可以空着。时区按设备初始化，保存后固定在所选 IANA 时区。工作日指当地周一到周五，不推算区域节假日。

**准入与排序分开**。详细方案先比较研究意图、具体贡献和摘要证据。意图低于 15/25 或贡献低于 6/15 时不入选。三项相加（证据最高 10 分），近期至少 27/50，往期至少 35/50。先排新成果、再排修订和历史，层内优先 A、B、C，显式偏好词仅影响同层排序。

入选卡片展示意图吻合（25）、团队影响（20）、社区热度（20）、出处与证据（15）、新鲜度（10）、开放复现（10）。未知项显示横线，不计分也不折算。当前缺少可靠团队履历来源，团队影响留空。社区热度只用当轮 GitHub 星标，取 5 × log10(1 + 星标数) 的四舍五入值，上限 20。热度和团队分不影响准入。其他领域缺少同类公开数字时，分数不宜横向比较。旧方案和本地规则仍显示各自的原有评分方式。

正式综述需另外保存检索式、检索日、平台、筛选过程与排除原因。可参照 [PRISMA 清单](https://www.prisma-statement.org/prisma-2020-checklist)。
