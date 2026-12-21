window.AssistantVoiceUI = {
  attach({input, send, run, notify, getStoryId}) {
    const button = document.createElement('button');
    button.id = 'assistantVoice';
    button.type = 'button';
    button.className = 'btn';
    button.textContent = '语音输入';
    button.title = '使用 Windows 在线语音键入（Win + H），可在发送前编辑文字';
    send.before(button);
    let opening = false;
    function sync() { button.disabled = opening || !getStoryId() || input.readOnly; }
    button.addEventListener('click', async () => {
      const storyId = getStoryId();
      if (!storyId || opening || input.readOnly) return;
      input.focus({preventScroll:true});
      opening = true;
      sync();
      try {
        await run('chat.voiceTyping', {storyId});
        if (getStoryId() === storyId) notify('看到系统面板提示正在聆听后开始说话。点麦克风可停止，核对文字后再发送。');
      } catch (error) {
        if (getStoryId() === storyId) notify(error.message);
      } finally { opening = false; sync(); }
    });
    sync();
    return {sync};
  }
};
