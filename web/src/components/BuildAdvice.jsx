import { buildProblem, firstError } from '@shared/build-advice.js'
import { Feedback } from './Feedback.jsx'
import { useI18n } from '../i18n.js'

const advice = {
  missing_tex: ['上次未找到 TeX。请在桌面端点「生成 PDF」，按提示安装或选择已有的 TeX。',
    'TeX was unavailable last time. In the desktop app, build the PDF and follow the prompts to install or select TeX.'],
  font: ['找不到字体。核对报错中的字体名，在本机安装或换成已安装的字体。使用 fontspec 时请选择 XeLaTeX 或 LuaLaTeX。',
    'Check the font name. Install it locally or choose an installed font. Use XeLaTeX or LuaLaTeX with fontspec.'],
  command: ['命令未定义。先检查命令拼写、大小写和导言区的宏包或自定义命令，再看后续报错。',
    'Undefined command. Check its spelling and case, then check the package or definition in the preamble before tackling later errors.'],
  unclosed: ['可能漏了结束符。从报错处往前检查花括号、命令参数和同名的 \\begin 与 \\end。错误位置可能在文件末尾之前。',
    'Check braces, command arguments and matching \\begin and \\end names before the reported location. The mistake can be well before the end of the file.'],
  math: ['检查公式两侧的 $ 和花括号是否配对。正文中的下划线请写成 \\_。',
    'Check paired $ delimiters and braces. Escape underscores in prose with \\_.'],
  package: ['找不到宏包或文档类。检查报错中的文件名，补齐模板文件或在 TeX 中安装对应宏包。',
    'Check the missing file name. Add the template files or install the corresponding TeX package.'],
  package_option: ['宏包无法识别某项设置。核对报错中的选项、名称拼写，以及当前安装的宏包版本。',
    'A package did not recognize a setting. Check the option name, spelling and installed package version.'],
  other: ['先处理下面的第一条错误，再重新编译。后续提示可能会一起消失。',
    'Fix the first error below and rebuild. Other messages may clear with it.'],
}

export function BuildAdvice({build, jumpTo, retry, busy}) {
  const {lang}=useI18n()
  const L=(zh,en)=>lang==='zh'?zh:en
  const reason=buildProblem(build), issue=firstError(build)
  return <div className="build-advice small">
    <div role="status">
      <strong>{build.status==='partial' ? L('上次生成的 PDF 仍有错误。','The last PDF was built with errors. ') :
        L('上次编译未生成新 PDF。','The last build produced no new PDF. ')}</strong>
      {build.streak>1 && <strong>{L(`连续 ${build.streak} 次出现相同错误。`,`Same first error in ${build.streak} consecutive builds. `)}</strong>}
      {L(...advice[reason])}
    </div>
    <div className="row gap wrap">
      {issue?.file && issue.line>0 && <button className="link small" onClick={()=>jumpTo(issue.file,issue.line)}>{L('定位首条错误','Go to first error')}</button>}
      {retry && <button className="link small" disabled={busy} onClick={retry}>{L('重新编译','Rebuild')}</button>}
      <Feedback area="compile" diagnostic={reason}/>
    </div>
  </div>
}
