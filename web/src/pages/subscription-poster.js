import qrcode from 'qrcode-generator'

// 二维码四周保留四个模块的静区，按整数像素绘制，海报缩放后仍可识别。
function code(ctx,url,x,y,side) {
  const qr=qrcode(0,'M')
  qr.addData(url,'Byte')
  qr.make()
  const n=qr.getModuleCount()
  const cell=Math.floor(side/(n+8))
  const pad=Math.floor((side-n*cell)/2)
  ctx.fillStyle='#fff'
  ctx.fillRect(x,y,side,side)
  ctx.fillStyle='#151b38'
  for(let i=0;i<n;i++) for(let j=0;j<n;j++) {
    if(qr.isDark(i,j)) ctx.fillRect(x+pad+j*cell,y+pad+i*cell,cell,cell)
  }
}

export function qrData(canvas,url){
  canvas.width=canvas.height=480
  code(canvas.getContext('2d'),url,0,0,480)
}

export function poster(canvas,{format,url,plan,schedule,papers,t,redFooter}) {
  const wide=format==='wide', tall=format==='tall'
  const w=canvas.width=wide?1200:1080
  const h=canvas.height=wide?630:tall?1440:1080
  const ctx=canvas.getContext('2d')
  const left=wide?60:70
  const font=(size,bold=500)=>{ctx.font=bold+' '+size+'px system-ui, "PingFang SC", sans-serif'}
  const text=(label,x,y,color='#fff')=>{ctx.fillStyle=color;ctx.fillText(label,x,y)}
  function lines(label,width) {
    const parts=String(label).match(/[\p{Script=Han}]|[A-Za-z0-9]+|[^\s]|\s+/gu)||[]
    const rows=[]
    let row=''
    for(const part of parts){
      if(ctx.measureText(row+part).width>width && row){rows.push(row.trim());row=''}
      for(const ch of part){
        if(ctx.measureText(row+ch).width>width){rows.push(row);row=''}
        row+=ch
      }
    }
    if(row.trim()) rows.push(row.trim())
    return rows
  }
  function block(label,x,y,maxWidth,size,maxLines,color,weight=680) {
    font(size,weight)
    const rows=lines(label,maxWidth)
    rows.slice(0,maxLines).forEach((line,i)=>{
      if(i===maxLines-1 && rows.length>maxLines){
        const chars=Array.from(line)
        while(chars.length && ctx.measureText(chars.join('')+'…').width>maxWidth) chars.pop()
        line=chars.join('')+'…'
      }
      text(line,x,y+Math.round(i*size*1.28),color)
    })
  }
  const bg=ctx.createLinearGradient(0,0,w,h)
  bg.addColorStop(0,'#171d52');bg.addColorStop(1,'#4843b6')
  ctx.fillStyle=bg;ctx.fillRect(0,0,w,h)
  ctx.save()
  ctx.translate(w-48,wide?148:290)
  ctx.rotate(-.55)
  for(let i=0;i<40;i++){
    ctx.beginPath()
    ctx.ellipse(0,i*3,135+i*10,90+i*4,0,0,Math.PI*2)
    ctx.strokeStyle='rgba(174,222,255,'+(0.09+i/155)+')'
    ctx.lineWidth=1.5
    ctx.stroke()
  }
  ctx.restore()
  const accent='#9ff1d3'
  font(36,700);text('Miraleaf',left,wide?75:100)
  font(26);text('  /  '+t('subShareTag'),left+164,wide?75:100,accent)
  const bottom=wide?408:tall?1132:790
  const size=wide?62:tall?85:75
  const titleWidth=wide?1030:934, maxLines=wide?2:3
  font(size,680)
  const titleY=(wide?178:tall?291:234)+Math.max(0,maxLines-lines(plan.name,titleWidth).length)*size*.64
  block(plan.name,left,titleY,titleWidth,size,maxLines,'#fff')
  const planY=wide?352:tall?650:555
  block(schedule,left,planY,w-2*left,wide?29:34,1,accent,600)
  block(plan.sources.join('    ·    '),left,planY+(wide?38:63),w-2*left,wide?22:29,1,'#e3e8ff',500)
  if(!wide && papers.length){
    const y=tall?811:689
    const picks=papers.slice(0,tall?2:1)
    picks.forEach((paper,i)=>{
      const row=y+i*143
      ctx.fillStyle='#ffffff42';ctx.fillRect(left,row-38,w-2*left,1)
      font(29,700);text('0'+(i+1),left,row+23,accent)
      block(paper.title,left+77,row+23,w-2*left-77,tall?33:30,2,'#fff',530)
    })
  }
  ctx.fillStyle='#f7f9ff';ctx.fillRect(0,bottom,w,h-bottom)
  if(redFooter){
    block(redFooter,left,bottom+(wide?128:172),w-2*left,wide?34:41,1,'#202759',700)
    return
  }
  const side=h-bottom-20
  code(ctx,url,w-side-left+20,bottom+10,side)
  font(wide?38:42,700);text(t('subShareScanPoster'),left,bottom+(wide?95:129),'#202759')
  block(new URL(url).host,left,bottom+(wide?146:187),w-side-2*left,26,1,'#586188',500)
}
