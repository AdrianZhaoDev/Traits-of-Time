import type { AppSnapshot, GameController } from './controller';
import { Ui, ink } from './ui';

export function buildStory(ui: Ui, story: NonNullable<AppSnapshot['story']>, width: number,
  busy: boolean, flashlight: string, controller: GameController): string {
  const gap = ui.px(8);
  const pad = ui.px(12);
  const border = ui.px(1.5);
  const contentWidth = width - 2 * (pad + border);
  const panel = (content: string, backgroundColor: string) => ui.view(content, {
    width, padding: pad, borderWidth: border, borderColor: ink.line,
    borderRadius: ui.px(8), backgroundColor, marginBottom: ui.px(16),
  });
  if (story.result) {
    const result = story.result;
    const friend = story.friend;
    return panel(ui.text(`你的选择：${result.label}`, contentWidth, { fontWeight: '800', marginBottom: gap })
      + ui.text(result.text, contentWidth, {}, 'storyOutcome'), ink.sunSoft)
      + (friend ? panel(ui.text(`朋友的选择：${friend.label}`, contentWidth, { fontWeight: '800', marginBottom: gap })
        + ui.text(friend.text, contentWidth)
        + ui.text(result.choiceId === friend.choiceId ? '你们选了同一个办法。' : '你们选了不同的办法。',
          contentWidth, { color: ink.muted, marginTop: gap }), ink.paper) : '');
  }

  const artSize = ui.px(52);
  const sole = () => ui.view('', { width: ui.px(9), height: ui.px(15), borderRadius: ui.px(5), backgroundColor: ink.accent })
    + ui.view('', { width: ui.px(7), height: ui.px(6), marginTop: ui.px(2), marginLeft: ui.px(1), borderRadius: ui.px(3), backgroundColor: ink.accent });
  const footprintWidth = ui.px(25);
  const evidence = story.mode === 'case' ? ui.row(
    ui.image(flashlight, artSize, artSize)
    + ui.view(sole(), { marginLeft: gap, marginTop: ui.px(10), width: ui.px(9) })
    + ui.view(sole(), { marginLeft: ui.px(5), marginBottom: ui.px(10), width: ui.px(9) }),
    artSize + gap + footprintWidth, { height: artSize, marginBottom: gap }) : '';
  return panel(evidence + ui.text(story.situation, contentWidth)
    + (story.fromFriend ? ui.text('选完就能看朋友的结果。', contentWidth,
      { color: ink.muted, marginTop: gap }) : ''), ink.paper)
    + story.choices.map(choice => ui.control(`storyChoice_${choice.id}`, choice.label,
      ui.text(choice.label, contentWidth, { fontWeight: '800' })
        + (choice.detail && choice.detail !== choice.label ? ui.text(choice.detail, contentWidth,
          { color: ink.text, marginTop: gap }) : ''),
      { width, padding: pad, borderWidth: border, minHeight: ui.px(48), marginBottom: gap },
      () => controller.chooseStory(choice.id), { disabled: busy })).join('');
}
