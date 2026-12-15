import { describe, expect, it } from 'vitest';
import { SiteSettingValidation } from '../src/app/module/site-setting/site-setting.validation.js';

const label = { en: 'About', bn: 'পরিচিতি' };
const navigation = {
  header: [{ label, href: '/about' }],
  headerButton: { href: '/contact' },
  footerQuick: [], footerServices: [], socials: [], offices: [],
};
describe('website navigation settings', () => {
  it('accepts existing flat menus and nested header links', () => {
    expect(SiteSettingValidation.update.safeParse({ navigation }).success).toBe(true);
    expect(SiteSettingValidation.update.safeParse({ navigation: { ...navigation, header: [{ ...navigation.header[0], children: [{ label, href: '/team' }] }] } }).success).toBe(true);
  });
  it('rejects unsafe child links', () => {
    expect(SiteSettingValidation.update.safeParse({ navigation: { ...navigation, header: [{ ...navigation.header[0], children: [{ label, href: 'javascript:alert(1)' }] }] } }).success).toBe(false);
  });
});
