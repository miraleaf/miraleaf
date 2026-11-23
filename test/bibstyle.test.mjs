import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBib } from '../shared/texdoc.js'
import { alphaLabel, compressNumbers, gbNames, pagePrefix, referenceText, sentenceCase, shortNames, sortReferences, standardReference } from '../shared/bibstyle.js'

// Every expected string below is what TeX printed for the same entry (TeX Live 2022: gbt7714 2.1.4 with BibTeX,
// biblatex 3.17 with biber, biblatex-gb7714-2015), read back from the PDF.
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
    'en-article': 'HINTON G E, SALAKHUTDINOV R R. Reducing the dimensionality of data with neural networks[J/OL]. Science, 2006, 313(5786): 504-507. DOI: 10.1126/science.1127647.',
    'en-many': 'SILVER D, HUANG A, MADDISON C J, et al. Mastering the game of Go with deep neural networks and tree search[J]. Nature, 2016, 529: 484-489.',
    'zh-book': '周志华. 机器学习[M]. 北京: 清华大学出版社, 2016.',
    'zh-book-ed': '李航. 统计学习方法[M]. 2 版. 北京: 清华大学出版社, 2019.',
    'en-book': 'GOODFELLOW I, BENGIO Y, COURVILLE A. Deep learning[M]. 1st ed. Cambridge, MA: MIT Press, 2016.',
    'en-conf': 'HE K, ZHANG X, REN S, et al. Deep residual learning for image recognition[C]//Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition. Las Vegas: IEEE, 2016: 770-778.',
    'zh-conf': '陈一, 林二. 面向小样本学习的原型网络改进[C]//第十届全国模式识别学术会议论文集. 上海: 上海交通大学出版社, 2021: 12-18.',
    'en-incoll': 'RUMELHART D E, HINTON G E, WILLIAMS R J. Learning internal representations by error propagation[M]//RUMELHART D E, MCCLELLAND J L. Parallel Distributed Processing. Cambridge, MA: MIT Press, 1986: 318-362.',
    'zh-phd': '王明. 自监督视觉表示学习研究[D]. 北京: 清华大学, 2022.',
    'en-master': 'SMITH J A. A study of masked image modeling[D]. Stanford: Stanford University, 2021.',
    'en-report': 'TURING A M. Intelligent machinery[R]. London: National Physical Laboratory, 1948.',
    'zh-standard': '全国信息与文献标准化技术委员会. 信息与文献参考文献著录规则: GB/T 7714—2015[S]. 北京: 中国标准出版社, 2015.',
    'zh-news': '刘洋. 人工智能助力科学研究[N]. 人民日报, 2023-05-12(7).',
    'zh-online': '国家统计局. 中华人民共和国2022年国民经济和社会发展统计公报[EB/OL]. (2023-02-28)[2023-06-01]. http://www.stats.gov.cn/sj/zxfb/202302/t20230228_1919011.html.',
    'en-online': 'OpenAI. GPT-4 technical report[EB/OL]. 2023[2023-04-02]. https://arxiv.org/abs/2303.08774.',
    'zh-patent': '张伟, 刘芳. 一种图像识别方法及装置: CN112345678A[P]. 2021-02-09.',
  }
  for (const [key, text] of Object.entries(expected)) assert.equal(referenceText(GB[key], bst), text, key)
  // author–year: the year follows the names
  assert.equal(referenceText(GB['zh-article'], bstYear), '张三, 李四, 王五, 等, 2020. 基于深度学习的图像识别方法综述[J]. 计算机学报, 43(5): 801-820.')
  assert.equal(referenceText(GB['en-conf'], bstYear), 'HE K, ZHANG X, REN S, et al., 2016. Deep residual learning for image recognition[C]//Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition. Las Vegas: IEEE: 770-778.')
  assert.equal(referenceText(GB['zh-news'], bstYear), '刘洋, 2023. 人工智能助力科学研究[N]. 人民日报(7).')
  assert.equal(referenceText(GB['en-online'], bstYear), 'OpenAI, 2023. GPT-4 technical report[EB/OL]. [2023-04-02]. https://arxiv.org/abs/2303.08774.')
  assert.equal(referenceText(GB['zh-patent'], bstYear), '张伟, 刘芳, 2021. 一种图像识别方法及装置: CN112345678A[P]. 2021-02-09.')
})

test('GB/T 7714—2015 as biblatex-gb7714-2015 prints it, where it differs', () => {
  assert.equal(referenceText(GB['en-article'], latex), 'HINTON G E, SALAKHUTDINOV R R. Reducing the Dimensionality of Data with Neural Networks[J]. Science, 2006, 313(5786): 504-507. DOI: 10.1126/science.1127647.')
  assert.equal(referenceText(GB['en-book'], latex), 'GOODFELLOW I, BENGIO Y, COURVILLE A. Deep Learning[M]. Cambridge, MA: MIT Press, 2016.')
  assert.equal(referenceText(GB['en-incoll'], latex), 'RUMELHART D E, HINTON G E, WILLIAMS R J. Learning Internal Representations by Error Propagation[G]//RUMELHART D E, MCCLELLAND J L. Parallel Distributed Processing. Cambridge, MA: MIT Press, 1986: 318-362.')
  assert.equal(referenceText(GB['zh-standard'], latex), '全国信息与文献标准化技术委员会. 信息与文献参考文献著录规则[S]. 北京: 中国标准出版社, 2015.')
  assert.equal(referenceText(GB['zh-online'], latex), '国家统计局. 中华人民共和国2022年国民经济和社会发展统计公报[EB/OL]. (2023-02-28) [2023-06-01]. http://www.stats.gov.cn/sj/zxfb/202302/t20230228_1919011.html.')
  assert.equal(referenceText(GB['zh-book-ed'], latexYear), '李航, 2019. 统计学习方法[M]. 2 版. 北京: 清华大学出版社.')
})

test('the order of the list: as cited, by name, Chinese entries first (by code in BibTeX, by pinyin in biblatex)', () => {
  const keys = Object.keys(GB)
  assert.deepEqual(sortReferences(keys, GB, bst), keys)
  const chinese = list => list.filter(key => GB[key].lang === 'zh').map(key => GB[key].people[0].family)
  assert.deepEqual(chinese(sortReferences(keys, GB, bstYear)), ['全国信息与文献标准化技术委员会', '刘洋', '周志华', '国家统计局', '张三', '张伟', '李航', '王明', '陈一'])
  assert.deepEqual(chinese(sortReferences(keys, GB, latexYear)), ['陈一', '国家统计局', '李航', '刘洋', '全国信息与文献标准化技术委员会', '王明', '张三', '张伟', '周志华'])
  const english = sortReferences(keys, GB, latexYear).filter(key => GB[key].lang !== 'zh')
  assert.deepEqual(english, ['en-book', 'en-conf', 'en-article', 'en-online', 'en-incoll', 'en-many', 'en-master', 'en-report'])
  assert.deepEqual(sortReferences(['missing', ...Object.keys(EN)], EN, { sort: 'name', format: 'biblatex' }).slice(0, 4), ['blair2010too', 'eisenstein1979printing', 'grafton1997footnote', 'he2016deep'])
})

test("biblatex's standard styles: numeric and author–year reference lists", () => {
  const numeric = key => standardReference(EN[key]).map(part => part.v).join('')
  assert.equal(numeric('blair2010too'), 'Ann M. Blair. Too Much to Know: Managing Scholarly Information before the Modern Age. New Haven: Yale University Press, 2010.')
  assert.equal(numeric('he2016deep'), 'Kaiming He et al. “Deep Residual Learning for Image Recognition”. In: Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition. IEEE, 2016, pp. 770–778.')
  assert.equal(numeric('hinton2006reducing'), 'Geoffrey E. Hinton and Ruslan R. Salakhutdinov. “Reducing the Dimensionality of Data with Neural Networks”. In: Science 313.5786 (2006), pp. 504–507. doi: 10.1126/science.1127647.')
  assert.equal(numeric('jardine1990studied'), 'Lisa Jardine and Anthony Grafton. ““Studied for Action”: How Gabriel Harvey Read His Livy”. In: Past & Present 129 (1990), pp. 30–78.')
  assert.equal(numeric('rumelhart1986learning'), 'David E. Rumelhart, Geoffrey E. Hinton, and Ronald J. Williams. “Learning Internal Representations by Error Propagation”. In: Parallel Distributed Processing. Ed. by David E. Rumelhart and James L. McClelland. Cambridge, MA: MIT Press, 1986, pp. 318–362.')
  assert.equal(numeric('smith2021study'), 'John A. Smith. “A Study of Masked Image Modeling”. PhD thesis. Stanford University, 2021.')
  assert.equal(numeric('openai2023gpt4'), 'OpenAI. GPT-4 Technical Report. 2023. url: https://arxiv.org/abs/2303.08774 (visited on 04/02/2023).')
  const year = { system: 'biblatex', format: 'biblatex', kind: 'authoryear' }
  assert.equal(referenceText(EN.sherman2008used, year), 'Sherman, William H. (2008). Used Books: Marking Readers in Renaissance England. Philadelphia: University of Pennsylvania Press.')
  assert.equal(referenceText(EN.hinton2006reducing, year), 'Hinton, Geoffrey E. and Ruslan R. Salakhutdinov (2006). “Reducing the Dimensionality of Data with Neural Networks”. In: Science 313.5786, pp. 504–507. doi: 10.1126/science.1127647.')
  assert.equal(referenceText(EN.he2016deep, year), 'He, Kaiming et al. (2016). “Deep Residual Learning for Image Recognition”. In: Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition. IEEE, pp. 770–778.')
  // titles of books are italic, titles of articles are quoted
  assert.deepEqual(standardReference(EN.blair2010too).filter(part => part.i).map(part => part.v), ['Too Much to Know: Managing Scholarly Information before the Modern Age'])
  assert.deepEqual(standardReference(EN.hinton2006reducing).filter(part => part.i).map(part => part.v), ['Science'])
})

test('labels and small pieces', () => {
  assert.deepEqual(['sherman2008used', 'jardine1990studied', 'rumelhart1986learning', 'he2016deep', 'openai2023gpt4'].map(key => alphaLabel(EN[key])), ['She08', 'JG90', 'RHW86', 'He+16', 'Ope23'])
  assert.deepEqual(['sherman2008used', 'jardine1990studied', 'rumelhart1986learning', 'he2016deep'].map(key => shortNames(EN[key], { max: 3 })), ['Sherman', 'Jardine and Grafton', 'Rumelhart, Hinton, and Williams', 'He et al.'])
  assert.deepEqual(['rumelhart1986learning', 'jardine1990studied'].map(key => shortNames(EN[key], { max: 2 })), ['Rumelhart et al.', 'Jardine and Grafton'])
  assert.deepEqual(['zh-article', 'zh-conf', 'zh-book', 'en-article'].map(key => shortNames(GB[key], { max: 1 })), ['张三 等', '陈一 等', '周志华', 'Hinton et al.'])
  assert.equal(gbNames(parseBib('@misc{x, author={Laurens van der Maaten and Jean-Pierre Serre}}').x.people, 'en'), 'VAN DER MAATEN L, SERRE J P')
  assert.deepEqual(['23', '30--32', 'chap. 2', '12, 14'].map(pagePrefix), ['p. 23', 'pp. 30–32', 'chap. 2', 'pp. 12, 14'])
  assert.equal(sentenceCase('Mastering the Game of {Go}: A New Approach to {AI}'), 'Mastering the game of Go: A new approach to AI')
  assert.equal(sentenceCase('{GPT-4} Technical Report'), 'GPT-4 technical report')
  assert.equal(compressNumbers([4, 5, 6, 1, 9]), '1, 4–6, 9')
  assert.equal(compressNumbers([1, 2], { min: 2, dash: '-' }), '1-2')
  assert.equal(compressNumbers([1, 2]), '1, 2')
})
