const drawingStyle = require('./drawing-style.cjs');
const {cleanBackdropTags, cleanBackdropNegatives, cleanTransparencyTags} = require('./character-action.cjs');

const policy = '这是带完整环境的小说插图。画面正面标签中写出当前镜头的地点、可见环境或空间与光线线索，依据正文，不确定时不要虚构具体地点。人物应位于场景中；角色定稿的透明底、白底、展示台和抠图构图不属于剧情。不要把它们写入正面提示词，也不要在负面提示词排除环境。保留剧情中的雪地、白墙、舞台、玻璃和抽象空间。';

function scene(prompt, negativePrompt = '') {
  const positive = cleanBackdropTags(prompt);
  const negative = cleanBackdropNegatives(negativePrompt);
  const joined = positive ? positive + ', detailed background' : 'detailed background';
  const needsBackground = positive !== prompt || negative !== negativePrompt;
  return {
    prompt: needsBackground && !/\bdetailed[ _]background\b/i.test(positive) && joined.length <= 16000 ? joined : positive,
    negativePrompt: negative
  };
}

function style(value) {
  const settings = drawingStyle.settings(value);
  return settings.enabled ? {...settings, prompt:cleanBackdropTags(settings.prompt) || 'detailed background',
    negativePrompt:cleanBackdropNegatives(settings.negativePrompt)} : settings;
}

function purpose(args, book) {
  if (args.portraitDraft) return 'portrait';
  if (args.bookJobKey) return 'story';
  if (args.drawingPurpose) return args.drawingPurpose;
  // Older scene plans have no purpose field. A user-edited manual prompt can still request a cutout.
  if (book.plan?.some(item => item.prompt === args.prompt && item.afterId === args.afterId)) return 'story';
  return 'manual';
}

function redrawPurpose(image, prompt) {
  if (image.portraitDraft) return 'portrait';
  if (image.drawingPurpose && image.drawingPurpose !== 'story') return image.drawingPurpose;
  if (!image.drawingPurpose && image.caption === '画风试画') return 'style-trial';
  const original = image.scenePrompt ?? image.prompt ?? '';
  if (prompt !== original) {
    const previous = new Set(), current = new Set();
    cleanBackdropTags(original, previous);
    cleanBackdropTags(prompt, current);
    for (const tag of current) if (!previous.has(tag)) return 'manual';
  }
  return 'story';
}

// A new background tag typed in the editor is user input, but a tag invented by
// the prompt-rewrite model is not. Only explicit positive requests opt it in.
function requestsCutout(instruction) {
  return String(instruction || '').split(/[。！？.!?，,;；\n]+/u).some(part => {
    const clause = part.trim().toLowerCase();
    if (/(?:不要|不用|别用|不想|不需要|无需|请勿|避免|去除|去掉|移除|替换掉|取消|without|never|don['’]t|\b(?:no|not|avoid|remove|replace the transparent background|rather than|instead of)\b)/u.test(clause)) return false;
    return /^(?:透明背景|背景透明|白底|白色背景|纯白背景|transparent background|white background)$/.test(clause) ||
      /(?:改为|改成|换成|换为|变成|设为|设置为|使用|保留|想要|生成|需要|画成|改用|做成)(?:一[个张]|纯)?(?:透明(?:的)?背景|纯白背景|白色背景|白底|透明(?:的)?底(?:图|色)?)(?:图|的图)?$/.test(clause) ||
      /(?:背景|底色)(?:改为|改成|换成|换为|变成|设为|设置为|用|要|保持|做成)(?:纯)?(?:透明|白色?)$/.test(clause) ||
      /\b(?:use|keep|with|to|give it|make) (?:an? |the )?(?:(?:transparent|white) (?:background|backdrop)|background transparent)$/.test(clause) || /\b(?:make|turn|change|set) (?:the |its |this )?background (?:to )?(?:transparent|white)$/.test(clause);
  });
}

function protectNegative(tags) {
  if (/(?:^|[,\n])\s*transparent[ _]background\s*(?:$|[,\n])/i.test(tags)) return tags;
  const next = tags ? tags + ', transparent background' : 'transparent background';
  return next.length <= 16000 ? next : tags;
}

function prepare(args, book, cast) {
  const drawingPurpose = purpose(args, book);
  const rawStyle = args.style ?? book.drawingStyle;
  const normalScene = drawingPurpose === 'story';
  const referenceAsset = drawingPurpose === 'portrait' || drawingPurpose === 'style-trial';
  const raw = {prompt:args.prompt, negativePrompt:args.negativePrompt || ''};
  const content = normalScene ? scene(raw.prompt, raw.negativePrompt) : raw;
  // Manual artwork keeps the background explicitly typed for this image. Its inherited
  // book style still cannot silently dictate a white or transparent canvas.
  let effectiveStyle = referenceAsset ? drawingStyle.settings(rawStyle) : style(rawStyle);
  if (drawingPurpose === 'manual' && cleanTransparencyTags(raw.prompt) !== raw.prompt) {
    effectiveStyle = {...effectiveStyle,negativePrompt:cleanTransparencyTags(effectiveStyle.negativePrompt)};
  }
  if (drawingPurpose === 'portrait' && args.transparentTrial === true) {
    const stylePrompt = cleanBackdropTags(effectiveStyle.prompt);
    effectiveStyle = {...effectiveStyle, prompt:stylePrompt || 'transparent background',
      negativePrompt:cleanTransparencyTags(effectiveStyle.negativePrompt)};
    content.negativePrompt = cleanTransparencyTags(content.negativePrompt);
  }
  const styled = drawingStyle.apply(content, effectiveStyle);
  if (normalScene && (args.bookJobKey || cast.characterPrompts.length || content.prompt !== raw.prompt ||
      content.negativePrompt !== raw.negativePrompt || (rawStyle?.enabled !== false && rawStyle?.prompt && rawStyle.prompt !== effectiveStyle.prompt))) {
    styled.negativePrompt = protectNegative(styled.negativePrompt);
  }
  return {drawingPurpose, content, styled};
}

module.exports = {policy, scene, style, redrawPurpose, requestsCutout, prepare};
