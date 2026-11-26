import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBib } from '../shared/texdoc.js'
import { alphaLabel, compressNumbers, gbNames, pagePrefix, referenceText, sentenceCase, shortNames, sortReferences, standardReference } from '../shared/bibstyle.js'

// Every expected string below is what TeX printed for the same entry (TeX Live 2022: gbt7714 2.1.4 with BibTeX,
// biblatex 3.17 with biber, biblatex-gb7714-2015), read back from the PDF. The entries themselves are made up.
const fixture = name => fs.readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8')
const GB = parseBib(fixture('references-gb7714.bib'))
const EN = parseBib(fixture('references-biblatex.bib'))
const bst = { system: 'natbib', format: 'gb7714', kind: 'numeric', sort: 'cite' }
const bstYear = { system: 'natbib', format: 'gb7714', kind: 'authoryear', sort: 'name' }
const latex = { system: 'biblatex', format: 'gb7714', kind: 'numeric', sort: 'cite' }
const latexYear = { system: 'biblatex', format: 'gb7714', kind: 'authoryear', sort: 'name' }

test('GB/T 7714—2015 as the gbt7714 BibTeX styles print it, by type of document', () => {
  const expected = {
    'zh-article': '张三, 李四, 王五, 等. 基于深度学习的图像识别方法综述[J]. 计算机学报, 2020, 43(5): 801-820.',
    'en-article': 'HOLLOWAY G E, SADYKOV R R. Compressing tabular data with shallow networks[J/OL]. Science, 2006, 311(4971): 512-515. DOI: 10.5555/science.0127647.',
    'en-many': 'SIEVERS D, HWANG A, MADIGAN C J, et al. Playing the game of Hex with learned evaluations and shallow search[J]. Nature, 2016, 531: 612-617.',
    'zh-book': '周文澜. 示例机器学习教程[M]. 北京: 清华大学出版社, 2016.',
    'zh-book-ed': '李知远. 示例统计学习讲义[M]. 2 版. 北京: 清华大学出版社, 2019.',
    'en-book': 'GOODWIN I, BENALI Y, COURTOIS A. Layered inference[M]. 1st ed. Cambridge, MA: MIT Press, 2016.',
    'en-conf': 'HALE K, ZIMMER X, RAO S, et al. Deep shortcut networks for image recognition[C]//Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition. Las Vegas: IEEE, 2016: 1184-1192.',
    'zh-conf': '陈一, 林二. 面向小样本学习的原型网络改进[C]//第十届全国模式识别学术会议论文集. 上海: 上海交通大学出版社, 2021: 12-18.',
    'en-incoll': 'RENWICK D E, HOLLOWAY G E, WILKES R J. Forming distributed codes by weight adjustment[M]//RENWICK D E, MCALLISTER J L. Connectionist Models of Cognition. Cambridge, MA: MIT Press, 1986: 204-251.',
    'zh-phd': '王明. 自监督视觉表示学习研究[D]. 北京: 示例大学, 2022.',
    'en-master': 'SMITH J A. A study of masked image modeling[D]. Example City: Example University, 2021.',
    'en-report': 'TUNSTALL A M. Reasoning machinery[R]. London: Northfield Computing Laboratory, 1948.',
    'zh-standard': '全国示例文献标准化技术委员会. 示例与文献示例条目著录规则: GB/T 99999—2015[S]. 北京: 中国标准出版社, 2015.',
    'zh-news': '刘洋. 人工智能助力科学研究[N]. 人民日报, 2023-05-12(7).',
    'zh-online': '国家示例统计局. 示例地区2022年经济和社会发展统计公报[EB/OL]. (2023-02-28)[2023-06-01]. http://www.example.org/sj/zxfb/202302/t20230228_9919011.html.',
    'en-online': 'NorthwindAI. NWL-4 technical report[EB/OL]. 2023[2023-04-02]. https://arxiv.org/abs/9903.08774.',
    'zh-patent': '张伟, 刘芳. 一种图像识别方法及装置: CN199345678A[P]. 2021-02-09.',
  }
  for (const [key, text] of Object.entries(expected)) assert.equal(referenceText(GB[key], bst), text, key)
  // author–year: the year follows the names
  assert.equal(referenceText(GB['zh-article'], bstYear), '张三, 李四, 王五, 等, 2020. 基于深度学习的图像识别方法综述[J]. 计算机学报, 43(5): 801-820.')
  assert.equal(referenceText(GB['en-conf'], bstYear), 'HALE K, ZIMMER X, RAO S, et al., 2016. Deep shortcut networks for image recognition[C]//Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition. Las Vegas: IEEE: 1184-1192.')
  assert.equal(referenceText(GB['zh-news'], bstYear), '刘洋, 2023. 人工智能助力科学研究[N]. 人民日报(7).')
  assert.equal(referenceText(GB['en-online'], bstYear), 'NorthwindAI, 2023. NWL-4 technical report[EB/OL]. [2023-04-02]. https://arxiv.org/abs/9903.08774.')
  assert.equal(referenceText(GB['zh-patent'], bstYear), '张伟, 刘芳, 2021. 一种图像识别方法及装置: CN199345678A[P]. 2021-02-09.')
})

test('GB/T 7714—2015 as biblatex-gb7714-2015 prints it, where it differs', () => {
  assert.equal(referenceText(GB['en-article'], latex), 'HOLLOWAY G E, SADYKOV R R. Compressing Tabular Data with Shallow Networks[J]. Science, 2006, 311(4971): 512-515. DOI: 10.5555/science.0127647.')
  assert.equal(referenceText(GB['en-book'], latex), 'GOODWIN I, BENALI Y, COURTOIS A. Layered Inference[M]. Cambridge, MA: MIT Press, 2016.')
  assert.equal(referenceText(GB['en-incoll'], latex), 'RENWICK D E, HOLLOWAY G E, WILKES R J. Forming Distributed Codes by Weight Adjustment[G]//RENWICK D E, MCALLISTER J L. Connectionist Models of Cognition. Cambridge, MA: MIT Press, 1986: 204-251.')
  assert.equal(referenceText(GB['zh-standard'], latex), '全国示例文献标准化技术委员会. 示例与文献示例条目著录规则[S]. 北京: 中国标准出版社, 2015.')
  assert.equal(referenceText(GB['zh-online'], latex), '国家示例统计局. 示例地区2022年经济和社会发展统计公报[EB/OL]. (2023-02-28) [2023-06-01]. http://www.example.org/sj/zxfb/202302/t20230228_9919011.html.')
  assert.equal(referenceText(GB['zh-book-ed'], latexYear), '李知远, 2019. 示例统计学习讲义[M]. 2 版. 北京: 清华大学出版社.')
})

test('the order of the list: as cited, by name, Chinese entries first (by code in BibTeX, by pinyin in biblatex)', () => {
  const keys = Object.keys(GB)
  assert.deepEqual(sortReferences(keys, GB, bst), keys)
  const chinese = list => list.filter(key => GB[key].lang === 'zh').map(key => GB[key].people[0].family)
  assert.deepEqual(chinese(sortReferences(keys, GB, bstYear)), ['全国示例文献标准化技术委员会', '刘洋', '周文澜', '国家示例统计局', '张三', '张伟', '李知远', '王明', '陈一'])
  assert.deepEqual(chinese(sortReferences(keys, GB, latexYear)), ['陈一', '国家示例统计局', '李知远', '刘洋', '全国示例文献标准化技术委员会', '王明', '张三', '张伟', '周文澜'])
  const english = sortReferences(keys, GB, latexYear).filter(key => GB[key].lang !== 'zh')
  assert.deepEqual(english, ['en-book', 'en-conf', 'en-article', 'en-online', 'en-incoll', 'en-many', 'en-master', 'en-report'])
  assert.deepEqual(sortReferences(['missing', ...Object.keys(EN)], EN, { sort: 'name', format: 'biblatex' }).slice(0, 4), ['blaine2010order', 'engelhardt1979printers', 'grantham1997notes', 'hale2016deep'])
})

test("biblatex's standard styles: numeric and author–year reference lists", () => {
  const numeric = key => standardReference(EN[key]).map(part => part.v).join('')
  assert.equal(numeric('blaine2010order'), 'Anna M. Blaine. Order in Abundance: Indexes and Commonplace Books before the Modern Age. New Haven: Yale University Press, 2010.')
  assert.equal(numeric('hale2016deep'), 'Keira Hale et al. “Deep Shortcut Networks for Image Recognition”. In: Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition. IEEE, 2016, pp. 1184–1192.')
  assert.equal(numeric('holloway2006compressing'), 'Gareth E. Holloway and Rustam R. Sadykov. “Compressing Tabular Data with Shallow Networks”. In: Science 311.4971 (2006), pp. 512–515. doi: 10.5555/science.0127647.')
  assert.equal(numeric('jarrett1990pen'), 'Lois Jarrett and Andrew Grantham. ““Pen in Hand”: How Ambrose Fenwick Read His Tacitus”. In: Past & Present 127 (1990), pp. 41–89.')
  assert.equal(numeric('renwick1986forming'), 'Daniel E. Renwick, Gareth E. Holloway, and Ronan J. Wilkes. “Forming Distributed Codes by Weight Adjustment”. In: Connectionist Models of Cognition. Ed. by Daniel E. Renwick and Joan L. McAllister. Cambridge, MA: MIT Press, 1986, pp. 204–251.')
  assert.equal(numeric('smith2021study'), 'John A. Smith. “A Study of Masked Image Modeling”. PhD thesis. Example University, 2021.')
  assert.equal(numeric('northwindai2023nwl4'), 'NorthwindAI. NWL-4 Technical Report. 2023. url: https://arxiv.org/abs/9903.08774 (visited on 04/02/2023).')
  const year = { system: 'biblatex', format: 'biblatex', kind: 'authoryear' }
  assert.equal(referenceText(EN.shepley2008marked, year), 'Shepley, Walter H. (2008). Marked Copies: Tracing Readers in Renaissance England. Philadelphia: University of Pennsylvania Press.')
  assert.equal(referenceText(EN.holloway2006compressing, year), 'Holloway, Gareth E. and Rustam R. Sadykov (2006). “Compressing Tabular Data with Shallow Networks”. In: Science 311.4971, pp. 512–515. doi: 10.5555/science.0127647.')
  assert.equal(referenceText(EN.hale2016deep, year), 'Hale, Keira et al. (2016). “Deep Shortcut Networks for Image Recognition”. In: Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition. IEEE, pp. 1184–1192.')
  // titles of books are italic, titles of articles are quoted
  assert.deepEqual(standardReference(EN.blaine2010order).filter(part => part.i).map(part => part.v), ['Order in Abundance: Indexes and Commonplace Books before the Modern Age'])
  assert.deepEqual(standardReference(EN.holloway2006compressing).filter(part => part.i).map(part => part.v), ['Science'])
})

test('labels and small pieces', () => {
  assert.deepEqual(['shepley2008marked', 'jarrett1990pen', 'renwick1986forming', 'hale2016deep', 'northwindai2023nwl4'].map(key => alphaLabel(EN[key])), ['She08', 'JG90', 'RHW86', 'Hal+16', 'Nor23'])
  assert.deepEqual(['shepley2008marked', 'jarrett1990pen', 'renwick1986forming', 'hale2016deep'].map(key => shortNames(EN[key], { max: 3 })), ['Shepley', 'Jarrett and Grantham', 'Renwick, Holloway, and Wilkes', 'Hale et al.'])
  assert.deepEqual(['renwick1986forming', 'jarrett1990pen'].map(key => shortNames(EN[key], { max: 2 })), ['Renwick et al.', 'Jarrett and Grantham'])
  assert.deepEqual(['zh-article', 'zh-conf', 'zh-book', 'en-article'].map(key => shortNames(GB[key], { max: 1 })), ['张三 等', '陈一 等', '周文澜', 'Holloway et al.'])
  assert.equal(gbNames(parseBib('@misc{x, author={Joris van der Velden and Jean-Luc Perrin}}').x.people, 'en'), 'VAN DER VELDEN J, PERRIN J L')
  assert.deepEqual(['23', '30--32', 'chap. 2', '12, 14'].map(pagePrefix), ['p. 23', 'pp. 30–32', 'chap. 2', 'pp. 12, 14'])
  assert.equal(sentenceCase('Playing the Game of {Hex}: A New Approach to {AI}'), 'Playing the game of Hex: A new approach to AI')
  assert.equal(sentenceCase('{NWL-4} Technical Report'), 'NWL-4 technical report')
  assert.equal(compressNumbers([4, 5, 6, 1, 9]), '1, 4–6, 9')
  assert.equal(compressNumbers([1, 2], { min: 2, dash: '-' }), '1-2')
  assert.equal(compressNumbers([1, 2]), '1, 2')
})
