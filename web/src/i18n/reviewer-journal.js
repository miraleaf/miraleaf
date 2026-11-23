/**
 * UI strings of the Reviewer panel's journal mode (venue keys and decisions are
 * those of lib/agent/reviewer.mjs), merged into the dictionaries by web/src/i18n.js.
 */
export default {
  zh: {
    reviewVenueConferences: '会议', reviewVenueJournals: '期刊',
    reviewVenue_journal: '通用', 'reviewVenue_journal-biomed': '生物医学与临床', 'reviewVenue_journal-lifesci': '生命科学（实验）', 'reviewVenue_journal-econ': '经济与定量社科',
    'reviewVenue_journal-math': '数学与理论物理', 'reviewVenue_journal-humanities': '人文与质性社科', 'reviewVenue_journal-chem': '化学与材料', 'reviewVenue_journal-engineering': '工程与计算机',
    reviewDecision_accept: '接受', reviewDecision_minor_revision: '小修', reviewDecision_major_revision: '大修', reviewDecision_reject_resubmit: '拒稿，可重投', reviewDecision_reject: '拒稿',
    reviewEditor: '责任编辑', reviewEditorLetter: '编辑决定', reviewNewWork: '需补充工作',
    reviewMust: '必须改（编辑的要求）', reviewShould: '应该改（审稿人的要求）', reviewCould: '可以改（作者自定）',
    reviewJournalIntro: '三位审稿人按所选学科通读全文并批注，各给出接受、小修、大修或拒稿的建议；责任编辑再写出决定和修改清单。方法论内置，运行时不联网。',
    reviewSimNoteJournal: '这是一次模拟：真实审稿人之间分歧很大，这里的决定只是模拟审稿人对当前稿件的判断，不是录用预测。',
  },
  en: {
    reviewVenueConferences: 'Conferences', reviewVenueJournals: 'Journals',
    reviewVenue_journal: 'General', 'reviewVenue_journal-biomed': 'Biomedicine & clinical', 'reviewVenue_journal-lifesci': 'Life sciences (lab)', 'reviewVenue_journal-econ': 'Economics & quantitative social science',
    'reviewVenue_journal-math': 'Mathematics & theoretical physics', 'reviewVenue_journal-humanities': 'Humanities & qualitative research', 'reviewVenue_journal-chem': 'Chemistry & materials', 'reviewVenue_journal-engineering': 'Engineering & computer science',
    reviewDecision_accept: 'Accept', reviewDecision_minor_revision: 'Minor revision', reviewDecision_major_revision: 'Major revision', reviewDecision_reject_resubmit: 'Reject & resubmit', reviewDecision_reject: 'Reject',
    reviewEditor: 'Handling editor', reviewEditorLetter: 'Decision letter', reviewNewWork: 'new work',
    reviewMust: 'Required revisions', reviewShould: 'Requested revisions', reviewCould: 'Optional suggestions',
    reviewJournalIntro: 'Three referees read and comment as their field does and each recommend accept, minor revision, major revision or reject; a handling editor then writes the decision and the revision list. The methodology is built in; nothing is fetched while a review runs.',
    reviewSimNoteJournal: 'This is a simulation. Real referees disagree; the decision is these simulated referees’ reading of the current draft, not a forecast.',
  },
}
