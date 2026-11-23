/**
 * Where papers appear, and the several ways one venue is written: the short
 * name people say ("NeurIPS"), the title its own proceedings carry in the
 * BibTeX the venue publishes ("Advances in Neural Information Processing
 * Systems"), and the abbreviation IEEE-style reference lists use ("Proc. Adv.
 * Neural Inf. Process. Syst."). A reference list is consistent when every
 * paper of one venue names it the same way; the table is what makes that
 * possible when entries come from arXiv, Crossref, DBLP and the venues' sites.
 *
 * `booktitle(year)` is the title in the venue's own BibTeX record for that
 * year (proceedings.neurips.cc, proceedings.iclr.cc, proceedings.mlr.press,
 * CVF open access, the AAAI and IJCAI proceedings). Venues whose records vary
 * by track or volume (the ACL Anthology) keep the title their record gives.
 * Abbreviations follow the word list of the IEEE Reference Guide; only venues
 * listed here are ever abbreviated — a name is never abbreviated by rule.
 */

const ordinal = n => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
const WORDS = ['Zeroth', 'First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth', 'Eleventh', 'Twelfth', 'Thirteenth', 'Fourteenth', 'Fifteenth', 'Sixteenth', 'Seventeenth', 'Eighteenth', 'Nineteenth']
const TENS = { 20: 'Twent', 30: 'Thirt', 40: 'Fort', 50: 'Fift' }
/** 28 → "Twenty-Eighth" (IJCAI and AAAI spell the number of the meeting out). */
export const ordinalWord = n => n < 20 ? WORDS[n] : n % 10 === 0 ? `${TENS[n - (n % 10)]}ieth` : `${TENS[n - (n % 10)]}y-${WORDS[n % 10]}`

const conference = (id, short, name, abbr, match, more = {}) => ({ id, short, name, abbr, match, kind: 'conference', ...more })
const journal = (id, short, name, abbr, match, more = {}) => ({ id, short, name, abbr, match, kind: 'journal', ...more })

export const VENUES = [
  conference('neurips', 'NeurIPS', 'Conference on Neural Information Processing Systems', 'Proc. Adv. Neural Inf. Process. Syst.', /neural information processing systems/i,
    { aliases: ['nips'], booktitle: () => 'Advances in Neural Information Processing Systems', volume: year => year >= 1988 ? String(year - 1987) : '', publisher: 'Curran Associates, Inc.', site: 'neurips' }),
  conference('iclr', 'ICLR', 'International Conference on Learning Representations', 'Proc. Int. Conf. Learn. Represent.', /international conference on learning representations/i,
    { booktitle: () => 'International Conference on Learning Representations', site: 'iclr' }),
  conference('icml', 'ICML', 'International Conference on Machine Learning', 'Proc. Int. Conf. Mach. Learn.', /international conference on machine learning/i,
    { booktitle: year => year >= 2000 ? `Proceedings of the ${ordinal(year - 1983)} International Conference on Machine Learning` : 'Proceedings of the International Conference on Machine Learning', series: 'Proceedings of Machine Learning Research', publisher: 'PMLR', site: 'pmlr' }),
  conference('aistats', 'AISTATS', 'International Conference on Artificial Intelligence and Statistics', 'Proc. Int. Conf. Artif. Intell. Statist.', /artificial intelligence and statistics/i,
    { series: 'Proceedings of Machine Learning Research', publisher: 'PMLR', site: 'pmlr' }),
  conference('uai', 'UAI', 'Conference on Uncertainty in Artificial Intelligence', 'Proc. Conf. Uncertainty Artif. Intell.', /uncertainty in artificial intelligence/i, { site: 'pmlr' }),
  conference('colt', 'COLT', 'Conference on Learning Theory', 'Proc. Conf. Learn. Theory', /conference on learning theory/i, { site: 'pmlr' }),
  conference('corl', 'CoRL', 'Conference on Robot Learning', 'Proc. Conf. Robot Learn.', /conference on robot learning/i, { site: 'pmlr' }),
  conference('cvpr', 'CVPR', 'IEEE/CVF Conference on Computer Vision and Pattern Recognition', 'Proc. IEEE/CVF Conf. Comput. Vis. Pattern Recognit. (CVPR)', /conference on computer vision and pattern recognition/i,
    { booktitle: year => `Proceedings of the ${year >= 2018 || !year ? 'IEEE/CVF' : 'IEEE'} Conference on Computer Vision and Pattern Recognition (CVPR)`, abbrOf: year => `Proc. ${year >= 2018 || !year ? 'IEEE/CVF' : 'IEEE'} Conf. Comput. Vis. Pattern Recognit. (CVPR)` }),
  conference('iccv', 'ICCV', 'IEEE/CVF International Conference on Computer Vision', 'Proc. IEEE/CVF Int. Conf. Comput. Vis. (ICCV)', /international conference on computer vision/i,
    { booktitle: year => `Proceedings of the ${year >= 2019 || !year ? 'IEEE/CVF' : 'IEEE'} International Conference on Computer Vision (ICCV)`, abbrOf: year => `Proc. ${year >= 2019 || !year ? 'IEEE/CVF' : 'IEEE'} Int. Conf. Comput. Vis. (ICCV)` }),
  conference('eccv', 'ECCV', 'European Conference on Computer Vision', 'Proc. Eur. Conf. Comput. Vis. (ECCV)', /european conference on computer vision|computer vision\s*[–—-]\s*eccv/i,
    { booktitle: () => 'Proceedings of the European Conference on Computer Vision (ECCV)' }),
  conference('wacv', 'WACV', 'IEEE/CVF Winter Conference on Applications of Computer Vision', 'Proc. IEEE/CVF Winter Conf. Appl. Comput. Vis. (WACV)', /winter conference on applications of computer vision/i),
  conference('acl', 'ACL', 'Annual Meeting of the Association for Computational Linguistics', 'Proc. Annu. Meeting Assoc. Comput. Linguistics', /annual meeting of the association for computational linguistics/i, { publisher: 'Association for Computational Linguistics', site: 'acl' }),
  conference('emnlp', 'EMNLP', 'Conference on Empirical Methods in Natural Language Processing', 'Proc. Conf. Empirical Methods Natural Lang. Process.', /empirical methods in natural language processing/i, { publisher: 'Association for Computational Linguistics', site: 'acl' }),
  conference('naacl', 'NAACL', 'Conference of the North American Chapter of the Association for Computational Linguistics', 'Proc. Conf. North Amer. Chapter Assoc. Comput. Linguistics', /north american chapter of the association for computational linguistics/i, { publisher: 'Association for Computational Linguistics', site: 'acl' }),
  conference('eacl', 'EACL', 'Conference of the European Chapter of the Association for Computational Linguistics', 'Proc. Conf. Eur. Chapter Assoc. Comput. Linguistics', /european chapter of the association for computational linguistics/i, { publisher: 'Association for Computational Linguistics', site: 'acl' }),
  conference('coling', 'COLING', 'International Conference on Computational Linguistics', 'Proc. Int. Conf. Comput. Linguistics', /international conference on computational linguistics/i, { site: 'acl' }),
  conference('aaai', 'AAAI', 'AAAI Conference on Artificial Intelligence', 'Proc. AAAI Conf. Artif. Intell.', /aaai conference on artificial intelligence/i,
    { booktitle: () => 'Proceedings of the AAAI Conference on Artificial Intelligence', publisher: 'AAAI Press' }),
  conference('ijcai', 'IJCAI', 'International Joint Conference on Artificial Intelligence', 'Proc. Int. Joint Conf. Artif. Intell.', /international joint conference on artificial intelligence/i,
    { booktitle: year => year >= 2016 ? `Proceedings of the ${ordinalWord(year - 1991)} International Joint Conference on Artificial Intelligence` : 'Proceedings of the International Joint Conference on Artificial Intelligence' }),
  conference('kdd', 'KDD', 'ACM SIGKDD Conference on Knowledge Discovery and Data Mining', 'Proc. ACM SIGKDD Int. Conf. Knowl. Discovery Data Mining', /sigkdd|acm .*knowledge discovery (and|&) data mining/i, { aliases: ['sigkdd'], publisher: 'Association for Computing Machinery' }),
  conference('www', 'WWW', 'The Web Conference', 'Proc. Web Conf.', /the web conference|world wide web conference/i, { publisher: 'Association for Computing Machinery' }),
  conference('sigir', 'SIGIR', 'International ACM SIGIR Conference on Research and Development in Information Retrieval', 'Proc. Int. ACM SIGIR Conf. Res. Develop. Inf. Retrieval', /research and development in information retrieval/i, { publisher: 'Association for Computing Machinery' }),
  conference('chi', 'CHI', 'CHI Conference on Human Factors in Computing Systems', 'Proc. CHI Conf. Human Factors Comput. Syst.', /human factors in computing systems/i, { publisher: 'Association for Computing Machinery' }),
  conference('siggraph', 'SIGGRAPH', 'ACM SIGGRAPH Conference', 'Proc. ACM SIGGRAPH', /^(acm )?siggraph( asia)?( conference( papers)?)?$/i, { publisher: 'Association for Computing Machinery' }),
  conference('icra', 'ICRA', 'IEEE International Conference on Robotics and Automation', 'Proc. IEEE Int. Conf. Robot. Autom. (ICRA)', /international conference on robotics and automation/i),
  conference('iros', 'IROS', 'IEEE/RSJ International Conference on Intelligent Robots and Systems', 'Proc. IEEE/RSJ Int. Conf. Intell. Robots Syst. (IROS)', /intelligent robots and systems/i),
  conference('rss', 'RSS', 'Robotics: Science and Systems', 'Proc. Robot.: Sci. Syst.', /robotics: science and systems/i, { booktitle: () => 'Proceedings of Robotics: Science and Systems' }),
  conference('icassp', 'ICASSP', 'IEEE International Conference on Acoustics, Speech and Signal Processing', 'Proc. IEEE Int. Conf. Acoust., Speech, Signal Process. (ICASSP)', /acoustics,? speech,? and signal processing/i),
  conference('interspeech', 'Interspeech', 'Annual Conference of the International Speech Communication Association', 'Proc. Interspeech', /international speech communication association/i, { booktitle: year => `Proc. Interspeech ${year}` }),
  conference('icde', 'ICDE', 'IEEE International Conference on Data Engineering', 'Proc. IEEE Int. Conf. Data Eng. (ICDE)', /international conference on data engineering/i),
  conference('sigmod', 'SIGMOD', 'ACM SIGMOD International Conference on Management of Data', 'Proc. ACM SIGMOD Int. Conf. Manage. Data', /management of data/i, { publisher: 'Association for Computing Machinery' }),
  conference('osdi', 'OSDI', 'USENIX Symposium on Operating Systems Design and Implementation', 'Proc. USENIX Symp. Oper. Syst. Des. Implement. (OSDI)', /operating systems design and implementation/i, { publisher: 'USENIX Association' }),
  conference('sosp', 'SOSP', 'ACM Symposium on Operating Systems Principles', 'Proc. ACM Symp. Oper. Syst. Princ. (SOSP)', /symposium on operating systems principles/i, { publisher: 'Association for Computing Machinery' }),
  conference('stoc', 'STOC', 'Annual ACM Symposium on Theory of Computing', 'Proc. Annu. ACM Symp. Theory Comput. (STOC)', /symposium on theory of computing/i, { publisher: 'Association for Computing Machinery' }),
  conference('focs', 'FOCS', 'IEEE Annual Symposium on Foundations of Computer Science', 'Proc. IEEE Annu. Symp. Found. Comput. Sci. (FOCS)', /foundations of computer science/i),
  conference('miccai', 'MICCAI', 'International Conference on Medical Image Computing and Computer-Assisted Intervention', 'Proc. Int. Conf. Med. Image Comput. Comput.-Assist. Intervent. (MICCAI)', /medical image computing and computer.assisted intervention/i),

  journal('jmlr', 'JMLR', 'Journal of Machine Learning Research', 'J. Mach. Learn. Res.', /^journal of machine learning research$|^jmlr$|^j\. mach\. learn\. res\.?$/i),
  journal('tmlr', 'TMLR', 'Transactions on Machine Learning Research', 'Trans. Mach. Learn. Res.', /^transactions on machine learning research$|^tmlr$|^trans\. mach\. learn\. res\.?$/i),
  journal('tpami', 'TPAMI', 'IEEE Transactions on Pattern Analysis and Machine Intelligence', 'IEEE Trans. Pattern Anal. Mach. Intell.', /transactions on pattern analysis and machine intelligence|^t?pami$|^ieee trans\. pattern anal\. mach\. intell\.?$/i),
  journal('ijcv', 'IJCV', 'International Journal of Computer Vision', 'Int. J. Comput. Vis.', /^international journal of computer vision$|^ijcv$|^int\. j\. comput\. vis(ion)?\.?$/i),
  journal('tip', 'TIP', 'IEEE Transactions on Image Processing', 'IEEE Trans. Image Process.', /^ieee transactions on image processing$|^ieee trans\. image process\.?$/i),
  journal('tnnls', 'TNNLS', 'IEEE Transactions on Neural Networks and Learning Systems', 'IEEE Trans. Neural Netw. Learn. Syst.', /transactions on neural networks and learning systems|^ieee trans\. neural networks? learn\. syst\.?$/i),
  journal('tkde', 'TKDE', 'IEEE Transactions on Knowledge and Data Engineering', 'IEEE Trans. Knowl. Data Eng.', /transactions on knowledge and data engineering|^ieee trans\. knowl\. data eng\.?$/i),
  journal('tro', 'T-RO', 'IEEE Transactions on Robotics', 'IEEE Trans. Robot.', /^ieee transactions on robotics$|^ieee trans\. robotics?\.?$/i),
  journal('ral', 'RA-L', 'IEEE Robotics and Automation Letters', 'IEEE Robot. Autom. Lett.', /^ieee robotics and automation letters$|^ieee robotics? autom\. lett\.?$/i),
  journal('ijrr', 'IJRR', 'The International Journal of Robotics Research', 'Int. J. Robot. Res.', /international journal of robotics research|^int\. j\. robotics? res\.?$/i),
  journal('tacl', 'TACL', 'Transactions of the Association for Computational Linguistics', 'Trans. Assoc. Comput. Linguistics', /^transactions of the association for computational linguistics$|^tacl$|^trans\. assoc\. comput\. linguistics\.?$/i),
  journal('cl', 'CL', 'Computational Linguistics', 'Comput. Linguistics', /^computational linguistics$|^comput\. linguistics\.?$/i),
  journal('tog', 'TOG', 'ACM Transactions on Graphics', 'ACM Trans. Graph.', /^acm transactions on graphics$|^acm trans\. graph\.?$/i),
  journal('cacm', 'CACM', 'Communications of the ACM', 'Commun. ACM', /^communications of the acm$|^commun\. acm$/i),
  journal('neco', 'Neural Comput.', 'Neural Computation', 'Neural Comput.', /^neural computation$|^neural comput\.?$/i),
  journal('nn', 'Neural Netw.', 'Neural Networks', 'Neural Netw.', /^neural networks$|^neural netw(orks)?\.?$/i),
  journal('ml', 'Mach. Learn.', 'Machine Learning', 'Mach. Learn.', /^machine learning$|^mach\. learn\.?$/i),
  journal('aij', 'AIJ', 'Artificial Intelligence', 'Artif. Intell.', /^artificial intelligence$|^artif\. intell\.?$/i),
  journal('jair', 'JAIR', 'Journal of Artificial Intelligence Research', 'J. Artif. Intell. Res.', /^journal of artificial intelligence research$|^j\. artif\. intell\. res\.?$/i),
  journal('pr', 'Pattern Recognit.', 'Pattern Recognition', 'Pattern Recognit.', /^pattern recognition$|^pattern recognit\.?$/i),
  journal('pieee', 'Proc. IEEE', 'Proceedings of the IEEE', 'Proc. IEEE', /^proceedings of the ieee$|^proc\. ieee$/i),
  journal('nature', 'Nature', 'Nature', 'Nature', /^nature$/i),
  journal('science', 'Science', 'Science', 'Science', /^science$/i),
  journal('pnas', 'PNAS', 'Proceedings of the National Academy of Sciences', 'Proc. Nat. Acad. Sci. USA', /^proceedings of the national academy of sciences( of the united states of america)?$|^pnas$|^proc\. natl?\. acad\. sci\.( u\.?s\.?a\.?)?$/i),
  journal('natmi', 'Nat. Mach. Intell.', 'Nature Machine Intelligence', 'Nature Mach. Intell.', /^nature machine intelligence$|^nat\. mach\. intell\.?$/i),
  journal('natcomm', 'Nat. Commun.', 'Nature Communications', 'Nature Commun.', /^nature communications$|^nat\. commun\.?$/i),
  journal('natmethods', 'Nat. Methods', 'Nature Methods', 'Nature Methods', /^nature methods$|^nat\. methods$/i),
  journal('prl', 'PRL', 'Physical Review Letters', 'Phys. Rev. Lett.', /^physical review letters$|^phys\. rev\. lett\.?$/i),
]

const PREPRINT_VENUE = /^(arxiv|corr|biorxiv|medrxiv|chemrxiv|ssrn|research ?square|techrxiv|psyarxiv|osf preprints?|preprints?(\.org)?|openreview)\b|\bpreprint\b|^computing research repository/i

/** Whether a venue string names a preprint server rather than a place of publication ("arXiv", "CoRR", "arXiv preprint arXiv:1706.03762"). */
export const isPreprintVenue = venue => PREPRINT_VENUE.test(String(venue ?? '').trim())

/**
 * The venue a string names, or null: "NeurIPS 2017", "Advances in Neural
 * Information Processing Systems 30", "ICLR (Poster)", "2016 IEEE Conference
 * on Computer Vision and Pattern Recognition (CVPR)", "Proc. CVPR".
 *
 * A name that merely begins like a known one is another venue
 * ("International Conference on Computer Vision, Image and Deep Learning",
 * "… on Machine Learning and Applications"), as is one whose own acronym
 * differs ("(PAKDD)"). A workshop, a findings volume or a companion volume of
 * a conference is not that conference: those keep the title their record gives.
 */
export function venueOf(text) {
  const raw = String(text ?? '').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
  if (!raw || isPreprintVenue(raw)) return null
  if (/\b(workshops?|findings|companion|tutorials?|demonstrations?|student research|doctoral|extended abstracts|datasets and benchmarks)\b/i.test(raw)) return null
  // What is left once the wrapping is gone: "Proceedings of the 38th …", "In …", a leading year, a trailing year or volume, "(Poster)".
  const bare = raw.replace(/^in:?\s+/i, '').replace(/^(the\s+)?\d{4}\s+/i, '').replace(/^proc(eedings|\.)?\s+(of\s+)?(the\s+)?/i, '').replace(/^(the\s+)?\d{4}\s+/i, '')
    .replace(/^((\d+(st|nd|rd|th))|[a-z]+(-[a-z]+)?(st|nd|rd|th))\s+/i, '').replace(/^annual\s+/i, '')
    .replace(/\s*\((poster|oral|spotlight|notable[^)]*|long papers?|short papers?|\d+)\)\s*/gi, ' ').replace(/[\s,:]+(\d{4}|\d{1,3}|'\d\d)$/, '').trim()
  const acronym = (bare.match(/\(([A-Za-z][A-Za-z-]{1,11})\)\s*$/)?.[1] ?? '').toLowerCase()
  const plain = bare.replace(/\s*\([^)]*\)\s*$/, '').toLowerCase()
  return VENUES.find(venue => {
    const names = [venue.short.toLowerCase(), ...(venue.aliases ?? [])]
    if (names.includes(plain) || names.includes(bare.toLowerCase())) return true
    if (acronym && !names.includes(acronym)) return false
    const match = bare.match(venue.match)
    if (!match) return false
    // "… on Machine Learning and Applications", "… on Computer Vision, Image and Deep Learning": the name goes on, so it is another venue's.
    const rest = bare.slice(match.index + match[0].length)
    return !/^\s*(,|and\b|&|for\b|in\b|with\b|theory\b)\s*[a-z]/i.test(rest) || /^\s*,\s*(vol(ume)?\.?|part)\b/i.test(rest)
  }) ?? null
}

/** The short name with its year, for a list: "NeurIPS 2017"; a venue the table does not know is shown as it is written. */
export function venueLabel(text, year = '') {
  const venue = venueOf(text)
  return venue ? `${venue.short}${year ? ` ${year}` : ''}` : String(text ?? '')
}

/**
 * How a venue is written in a reference list. `form`:
 * - `official`: the title of the venue's own proceedings (what its BibTeX gives);
 * - `abbr`: the IEEE-style abbreviation, for the venues the table knows;
 * - `short`: the acronym alone ("CVPR"), as vision papers often print it.
 * A venue the table does not know is returned as written, minus a leading year ("2016 IEEE Conference on …").
 */
export function venueName(text, { form = 'official', year = '' } = {}) {
  const raw = String(text ?? '').replace(/\s+/g, ' ').trim()
  const venue = venueOf(raw)
  const y = Number(String(year).slice(0, 4)) || 0
  if (!venue) {
    // Crossref names IEEE proceedings by their year ("2023 IEEE International Conference on …"): as a book title that is "Proceedings of the …".
    const dated = raw.match(/^(\d{4})\s+((?:IEEE|ACM|IEEE\/[A-Z]+|International|\d+(?:st|nd|rd|th))\b.*)$/)
    return dated ? `Proceedings of the ${dated[1]} ${dated[2]}` : raw
  }
  if (form === 'short') return venue.short
  if (form === 'abbr') return venue.abbrOf?.(y) ?? venue.abbr
  if (venue.kind === 'journal') return venue.name
  if (venue.booktitle) return venue.booktitle(y)
  // No fixed title of its own (the ACL Anthology's vary by year and volume): the record's, when it is one; a bare acronym is spelled out.
  return raw.length <= venue.short.length + 12 && !/proceedings|conference|symposium|meeting/i.test(raw) ? `Proceedings of the ${venue.name}` : raw.replace(/^(\d{4})\s+(.*)$/, 'Proceedings of the $1 $2')
}
