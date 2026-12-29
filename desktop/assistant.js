const byId=id=>document.getElementById(id)
const form=document.querySelector('form')
const keys=window.assistantKeys
keys.info().then(({name,label,origin,host,model,zh,configured,persisted,canSave})=>{
  const L=(cn,en)=>zh?cn:en
  document.documentElement.lang=zh?'zh':'en'
  document.querySelector('h1').textContent=label
  byId('local').textContent=L('仅限本机','On this computer')
  byId('host').textContent=L('当前服务 ','Workspace ')+origin+' · '+L('模型接口 ','Provider ')+host
  byId('portal').textContent=L('打开服务商控制台 ↗','Provider console ↗')
  byId('portal').onclick=()=>keys.portal()
  byId('key').placeholder=configured?L('已配置，留空保留原密钥','Configured · leave blank to keep the key'):L('粘贴服务商的 API Key','Enter your provider API key')
  byId('key').required=!configured
  byId('modelLabel').textContent=name==='doubao'?L('模型 ID 或推理接入点 ID','Model or endpoint ID'):L('模型 ID','Model ID')
  byId('model').value=model
  byId('model').placeholder=L('请输入已开通的模型 ID','Enter an enabled model ID')
  byId('remember').disabled=!canSave
  byId('remember').checked=!!persisted
  byId('rememberLabel').textContent=canSave?L('使用系统加密保存到本机','Save on this computer with OS encryption'):L('系统加密不可用，仅本次使用','Encryption unavailable. Use for this session only.')
  byId('tip').textContent=L('不勾选时，密钥仅保留到退出应用或账号切换。对话和获准读取的内容直接发送至服务商，费用由服务商收取。','Unchecked keys expire on sign-out or app exit. Your provider receives the chat and approved data and may charge for usage.')
  byId('remove').hidden=!configured
  byId('remove').textContent=L('删除密钥','Delete key')
  byId('cancel').textContent=L('取消','Cancel')
  byId('save').textContent=L('保存','Save')
  byId('cancel').onclick=()=>keys.cancel()
  window.onkeydown=event=>{if(event.key==='Escape')keys.cancel()}
  async function submit(value) {
    for(const el of form.querySelectorAll('button'))el.disabled=true
    const failure=await keys.save(value).catch(()=>'failed')
    byId('key').value=''
    if (!failure) return
    const errors={invalid:L('请核对模型 ID。','Check the model ID.'),key:L('请重新输入有效的密钥。','Enter a valid API key.'),
      account:L('登录状态已变更，请返回项目重试。','Your sign-in changed. Return to the project.')}
    byId('error').textContent=errors[failure]||L('保存失败，请取消勾选本机保存后重试。','Could not save. Try session-only access.')
    for(const el of form.querySelectorAll('button'))el.disabled=false
  }
  byId('remove').onclick=()=>{
    byId('remove').textContent=L('确认删除此密钥？','Confirm deletion?')
    byId('remove').onclick=()=>submit({remove:true})
  }
  form.onsubmit=event=>{
    event.preventDefault()
    submit({key:byId('key').value,model:byId('model').value.trim(),remember:byId('remember').checked})
  }
  form.hidden=false
  byId('key').focus()
})
