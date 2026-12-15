// THE ONE PLACE TO EDIT THE CHAT FACE COLORS.
// Each face has a label pill (background + text) and a card border, all Atlassian theme tokens (they switch with dark mode).
// "preview" holds the matching hex colors used by the PNG previews (npm run preview:chat), so edit both together.
// Current: Available amber, Reading purple, Thinking blue, Responding teal, Waiting orange, Complete green. No red.
export const FACE_COLORS = /** @type {const} */ ({
  available: { name: 'amber', border: 'color.border.accent.yellow', bg: 'color.background.accent.yellow.subtle', text: 'color.text.accent.yellow.bolder', preview: { pill: '#7A6014', ink: '#FFF0C4', border: '#F5CD47' } },
  reading: { name: 'purple', border: 'color.border.accent.purple', bg: 'color.background.accent.purple.subtle', text: 'color.text.accent.purple.bolder', preview: { pill: '#5E48A0', ink: '#EEE8FF', border: '#9F8FEF' } },
  thinking: { name: 'blue', border: 'color.border.accent.blue', bg: 'color.background.accent.blue.subtle', text: 'color.text.accent.blue.bolder', preview: { pill: '#27549E', ink: '#DEEBFF', border: '#579DFF' } },
  responding: { name: 'teal', border: 'color.border.accent.teal', bg: 'color.background.accent.teal.subtle', text: 'color.text.accent.teal.bolder', preview: { pill: '#186870', ink: '#D6F6F8', border: '#60C6D2' } },
  waiting: { name: 'orange', border: 'color.border.accent.orange', bg: 'color.background.accent.orange.subtle', text: 'color.text.accent.orange.bolder', preview: { pill: '#8C4E14', ink: '#FFE8D0', border: '#F09646' } },
  complete: { name: 'green', border: 'color.border.accent.green', bg: 'color.background.accent.green.subtle', text: 'color.text.accent.green.bolder', preview: { pill: '#1C6648', ink: '#DCF8E8', border: '#4BCE97' } },
});
