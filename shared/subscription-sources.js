export const sourceNames = {
  arxiv:'arXiv', crossref:'Crossref', openalex:'OpenAlex', pubmed:'PubMed', eric:'ERIC', datacite:'DataCite',
}
export const sourceSites = {
  arxiv:'https://info.arxiv.org/help/availability.html',
  crossref:'https://www.crossref.org/documentation/retrieve-metadata/rest-api/rest-api-filters/',
  openalex:'https://help.openalex.org/data/works/dates/',
  pubmed:'https://www.ebi.ac.uk/training/online/courses/embl-ebi-programmatically/europe-pmc-programmatically/',
  eric:'https://eric.ed.gov/api/', datacite:'https://support.datacite.org/docs/api-queries',
}
export const furtherReading = {
  PhilPapers:'https://philpapers.org/', DOAB:'https://www.doabooks.org/', 'RePEc NEP':'https://ideas.repec.org/n/',
  WDI:'https://datatopics.worldbank.org/world-development-indicators/', ICPSR:'https://www.icpsr.umich.edu/sites/ICPSR/find-data',
  'UN Digital Library':'https://digitallibrary.un.org/', CourtListener:'https://www.courtlistener.com/', '国家法律法规数据库':'https://flk.npc.gov.cn/',
  '国家哲学社会科学文献中心':'https://www.ncpssd.cn/', 'APA PsycInfo':'https://www.apa.org/pubs/databases/psycinfo/coverage.html',
  'OSF Preprints':'https://osf.io/preprints/', 'ACL Anthology':'https://aclanthology.org/', 'Library of Congress':'https://www.loc.gov/collections/',
  Europeana:'https://www.europeana.eu/en/collections', 'US National Archives':'https://catalog.archives.gov/',
  'zbMATH Open':'https://zbmath.org/', INSPIRE:'https://inspirehep.net/', 'NASA ADS':'https://ui.adsabs.harvard.edu/',
  ChemRxiv:'https://chemrxiv.org/', 'NASA Earthdata':'https://search.earthdata.nasa.gov/', PANGAEA:'https://www.pangaea.de/',
  dblp:'https://dblp.org/', CVF:'https://openaccess.thecvf.com/', 'IEEE Xplore':'https://ieeexplore.ieee.org/',
  'FAO AGRIS':'https://www.fao.org/agris/', Cochrane:'https://www.cochrane.org/evidence',
  'ClinicalTrials.gov':'https://clinicaltrials.gov/', INFORMS:'https://pubsonline.informs.org/',
  'Cooper Hewitt':'https://collection.cooperhewitt.org/', 'World Bank Data':'https://data.worldbank.org/',
}

// 仅供无模型时的词语转换。没有预设订阅或固定选题。
export const profiles = ['compute','text','law','social','empirical','formal','field','lab','clinical']
export const concepts = [
  ['随机对照试验','随机对照研究','随机试验','RCT','randomized controlled trial','randomised controlled trial','randomized trial','randomised trial'],
  ['系统综述','systematic review'], ['综述','review','meta-analysis'], ['队列研究','cohort study','cohort studies'],
  ['双重差分','双差法','difference-in-differences','difference-in-difference'],
  ['课堂干预','classroom intervention'], ['小学','小学教育','primary school','elementary school'],
  ['预印本','preprint'], ['期刊论文','期刊','journal article'], ['会议论文','conference paper','proceedings article'],
  ['专著','书籍','图书','book'], ['书章','章节','book chapter'], ['数据集','dataset'], ['开放获取','open access'],
  ['中国','中国研究','中国样本','China','Chinese'], ['美国','United States','U.S.'], ['中文','Chinese language'],
  ['真机','真机实验','real robot','real-world robot','physical robot'], ['开源','open source','open-source'],
  ['儿童','child','children','pediatric','paediatric'], ['中学生','secondary school','middle school'],
  ['高等教育','higher education'], ['糖尿病','diabetes','diabetic'], ['高血压','hypertension','high blood pressure'],
  ['世界模型','world model','world models','world simulator'],
  ['视频生成','video generation','video synthesis'], ['具身智能','embodied AI','embodied intelligence'],
  ['机器人','机器人方向','robot','robotics'], ['触觉','具身触觉','tactile sensing','tactile manipulation'],
  ['闭环控制','闭环','closed-loop'], ['口述史','oral history'], ['遥感','remote sensing'], ['土地覆盖','land cover'],
  ['医疗','医学','medical','clinical'], ['自动驾驶','autonomous driving','self-driving'], ['游戏','游戏场景','game','gaming'],
]
export const relatedTerms = word => concepts.find(list => list.some(v => v.toLowerCase() === word.toLowerCase())) || [word]
