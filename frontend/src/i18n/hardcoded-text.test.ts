import { findHardcodedText, JAPANESE_LETTERS, VIETNAMESE_ONLY_LETTERS } from './hardcoded-text';

describe('findHardcodedText', () => {
  it('flags literal Japanese text between JSX tags', () => {
    const src = ['<View>', '  <Text>こんにちは</Text>', '</View>'].join('\n');
    expect(findHardcodedText(src)).toEqual([{ line: 2, text: 'こんにちは' }]);
  });

  it('flags literal text on a later line of a multi-line JSX element', () => {
    const src = ['<Text style={s}>', '  Hello there', '</Text>'].join('\n');
    expect(findHardcodedText(src)).toEqual([{ line: 2, text: 'Hello there' }]);
  });

  it('flags a literal string in a listed prop', () => {
    expect(findHardcodedText('<Input placeholder="abc" />')).toEqual([
      { line: 1, text: 'abc' },
    ]);
    expect(findHardcodedText("<Button title='OK' />")).toEqual([{ line: 1, text: 'OK' }]);
    expect(findHardcodedText('<Icon accessibilityLabel="close" alt="x" />')).toHaveLength(2);
    expect(findHardcodedText('<Field label="Name" />')).toEqual([{ line: 1, text: 'Name' }]);
  });

  it('flags a literal title in an options object', () => {
    expect(findHardcodedText("const o = { title: 'Home' };")).toEqual([
      { line: 1, text: 'Home' },
    ]);
  });

  it('flags Vietnamese letters even outside JSX', () => {
    const src = ['const a = 1;', "const msg = 'Đăng nhập';"].join('\n');
    const found = findHardcodedText(src);
    expect(found).toHaveLength(1);
    expect(found[0].line).toBe(2);
    expect(found[0].text).toContain('Đăng nhập');
  });

  it('flags Vietnamese letters with tone marks only', () => {
    expect(findHardcodedText("const a = 'tiếng';")).toHaveLength(1);
    expect(findHardcodedText("const a = 'Ặ';")).toHaveLength(1);
  });

  it('flags literal text next to JSX expressions', () => {
    expect(findHardcodedText('<Text>Hello {name}</Text>')).toEqual([{ line: 1, text: 'Hello' }]);
    expect(findHardcodedText('<Text>{n} 件</Text>')).toEqual([{ line: 1, text: '件' }]);
    expect(findHardcodedText('<Text>{a} and {b}</Text>')).toEqual([{ line: 1, text: 'and' }]);
    expect(findHardcodedText('<Text>{a}{b}</Text>')).toEqual([]);
  });

  it('flags string literals wrapped in braces', () => {
    expect(findHardcodedText("<Input title={'x'} />")).toHaveLength(1);
    expect(findHardcodedText('<Input title={"x"} />')).toHaveLength(1);
    expect(findHardcodedText('<Input title={`x`} />')).toHaveLength(1);
    expect(findHardcodedText("<Text>{'x'}</Text>")).toEqual([{ line: 1, text: 'x' }]);
    expect(findHardcodedText('<Text>{`x`}</Text>')).toEqual([{ line: 1, text: 'x' }]);
    expect(findHardcodedText('<Text>{`x ${a}`}</Text>')).toHaveLength(1);
  });

  it("does not flag a JSX spacer {' '}", () => {
    expect(findHardcodedText("<Text>{a}{' '}{b}</Text>")).toEqual([]);
  });

  it('flags props whose name ends with title/label/placeholder/hint/alt', () => {
    expect(findHardcodedText('<Tab tabBarLabel="Home" />')).toHaveLength(1);
    expect(findHardcodedText("const o = { headerTitle: 'Home' };")).toHaveLength(1);
    expect(findHardcodedText('<B accessibilityHint="Opens" />')).toHaveLength(1);
    expect(findHardcodedText('<B aria-label="Close" />')).toHaveLength(1);
    expect(findHardcodedText('<B testID="x" />')).toEqual([]);
  });

  it('does not flag code that merely looks like JSX text', () => {
    const src = [
      'if (a) {',
      '  x();',
      '} else {',
      '  y();',
      '}',
      'if (a > b) { z(); }',
      'const f = async () => { await g(); };',
    ].join('\n');
    expect(findHardcodedText(src)).toEqual([]);
  });

  it('flags Japanese string literals outside JSX', () => {
    expect(findHardcodedText("Alert.alert('削除しますか');")).toEqual([
      { line: 1, text: "Alert.alert('削除しますか');" },
    ]);
    expect(findHardcodedText("const label = '保存';")).toHaveLength(1);
    expect(findHardcodedText('const a = "ひらがな";')).toHaveLength(1);
    expect(findHardcodedText('const a = `カタカナ ${x}`;')).toHaveLength(1);
    expect(findHardcodedText("const a = 'ｶﾀｶﾅ';")).toHaveLength(1);
    expect(findHardcodedText("const a = 'ok';\nconst b = '漢字';")).toEqual([
      { line: 2, text: "const b = '漢字';" },
    ]);
  });

  it('flags Japanese literals in non-JSX mode too', () => {
    expect(findHardcodedText("const label = '保存';", { skipJsx: true })).toHaveLength(1);
    expect(findHardcodedText('<Text>こんにちは</Text>', { skipJsx: true })).toEqual([]);
  });

  it('does not flag Japanese in comments or plain ASCII literals', () => {
    const src = ["// 保存する", "/* 削除 */", "const a = 'save';"].join('\n');
    expect(findHardcodedText(src)).toEqual([]);
  });

  it('does not flag translated text', () => {
    const src = ["<Text>{t('app.name')}</Text>", "<Input placeholder={t('x')} />"].join('\n');
    expect(findHardcodedText(src)).toEqual([]);
  });

  it('does not flag whitespace between tags or JSX expressions', () => {
    const src = ['<View>', '  <Text>', '    {value}', '  </Text>  <Text> </Text>', '</View>'].join(
      '\n',
    );
    expect(findHardcodedText(src)).toEqual([]);
  });

  it('does not flag style objects, testID, arrow functions or generics', () => {
    const src = [
      "const styles = StyleSheet.create({ title: { fontSize: 28, color: '#fff' } });",
      '<View testID="home-screen" style={styles.title} />',
      'const f = (a: number) => <View />;',
      'const m: Record<string, number> = {};',
      'if (a > 1 && b < 2) {}',
    ].join('\n');
    expect(findHardcodedText(src)).toEqual([]);
  });

  it('ignores props with empty literal values', () => {
    expect(findHardcodedText('<Input placeholder="" />')).toEqual([]);
  });

  it('ignores text inside comments', () => {
    const src = ['// Đăng nhập', '/* <Text>abc</Text> */', '/**', ' * tiếng Việt', ' */', 'const a = 1;'].join(
      '\n',
    );
    expect(findHardcodedText(src)).toEqual([]);
  });

  it('keeps URLs with // in strings from being treated as comments', () => {
    const src = "const u = 'http://x'; const s = 'Đăng';";
    expect(findHardcodedText(src)).toHaveLength(1);
  });
});

describe('JAPANESE_LETTERS', () => {
  it('matches kana, kanji and half-width kana', () => {
    for (const ch of ['あ', 'ア', 'ー', '漢', '㐀', 'ｱ']) {
      expect(JAPANESE_LETTERS.test(ch)).toBe(true);
    }
  });

  it('does not match ASCII or Vietnamese text', () => {
    expect(JAPANESE_LETTERS.test('Shisetsu Talk 123 Đăng nhập')).toBe(false);
  });
});

describe('VIETNAMESE_ONLY_LETTERS', () => {
  it('matches Vietnamese letters', () => {
    for (const ch of ['ă', 'â', 'đ', 'ê', 'ô', 'ơ', 'ư', 'Đ', 'ế', 'ạ', 'ữ', 'ã', 'ỹ']) {
      expect(VIETNAMESE_ONLY_LETTERS.test(ch)).toBe(true);
    }
  });

  it('does not match Japanese or plain ASCII text', () => {
    expect(VIETNAMESE_ONLY_LETTERS.test('施設トーク ひらがな カタカナ Shisetsu Talk 123')).toBe(false);
  });
});
