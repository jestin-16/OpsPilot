// Read once on mount and on theme changes. Canvas drawing doesn't inherit CSS colors.
export function landingPalette(element: Element) {
  const style = getComputedStyle(element);
  const token = (name: string) => style.getPropertyValue('--' + name).trim();
  const green = token('positive'), coral = token('negative'), blue = token('info');
  return {
    ink: style.color,
    paper: token('canvas'),
    accent: token('accent'),
    green, coral, blue,
    signals: [coral, blue, green],
    sparks: [coral, blue, token('gold'), green, token('pink')],
    light: style.colorScheme === 'light',
  };
}
