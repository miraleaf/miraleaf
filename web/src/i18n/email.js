/** Account verification and password recovery. */
export default {
  zh: {
    signupCode: '邮箱验证码', sendCode: '发送验证码', resendIn: '{s} 秒后可重发', codeSentTo: '验证码已发送到 {email}，{minutes} 分钟内有效',
    forgotPassword: '忘记密码？', resetPassword: '重置密码', backToLogin: '返回登录', confirmPassword: '确认新密码',
    resetCode: '8 位重置验证码', resetSent: '如果该邮箱已验证且账户可用，你会收到一封邮件。验证码 10 分钟内有效，请同时查看垃圾邮件。',
    resetWarning: '重置后所有设备将退出登录，访问令牌也会撤销。', resetDone: '密码已重置，请使用新密码登录。',
    resetUnavailable: '本站不支持通过邮件重置密码，请联系管理员。', passwordMismatch: '两次输入的新密码不一致。',
  },
  en: {
    signupCode: 'Code from the email', sendCode: 'Send code', resendIn: 'Again in {s}s', codeSentTo: 'Code sent to {email}, valid for {minutes} minutes',
    forgotPassword: 'Forgot password?', resetPassword: 'Reset password', backToLogin: 'Back to sign in', confirmPassword: 'Confirm new password',
    resetCode: '8-digit reset code', resetSent: 'If this email belongs to an active, verified account, a code will arrive shortly. Check your spam folder too. The code expires in 10 minutes.',
    resetWarning: 'Resetting signs you out on all devices and revokes your access tokens.', resetDone: 'Password reset. Sign in with your new password.',
    resetUnavailable: 'Email reset is unavailable on this server. Contact your administrator.', passwordMismatch: 'The new passwords do not match.',
  },
}
