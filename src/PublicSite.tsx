import { BusinessType, SuggestedTools } from './BusinessPos';
import { db } from './lib';
import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  ArrowRight,
  BarChart3,
  Boxes,
  ChevronDown,
  CirclePlay,
  FileText,
  Languages,
  Menu,
  MessageCircle,
  ShoppingBag,
  Store,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { ShopArt } from './ShopArt';
import './public-site.css';

const email = 'seoplus.esolutions.official@gmail.com';
const whatsapp = 'https://wa.me/94775703481?text=';

function InviteRequest({ t }: { t: (en: string, si: string) => string }) {
  const [businessType, setBusinessType] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'failed'>('idle');
  if (state === 'sent')
    return (
      <div className="ps-request" role="status">
        <h3>{t('Request submitted', 'ඉල්ලීම යැව්වා')}</h3>
        <p>
          {t(
            'SEO PLUS reviews new requests before sending an invitation by email. If you already have an account, log in below.',
            'SEO PLUS කණ්ඩායම අලුත් ඉල්ලීම් පරීක්ෂා කර ඊමේල් මගින් ආරාධනා එවයි. ගිණුමක් දැනටමත් තිබේ නම් පහතින් පිවිසෙන්න.',
          )}
        </p>
      </div>
    );
  return (
    <form
      id="seller-request"
      className="ps-request"
      onSubmit={async (event) => {
        event.preventDefault();
        if (state === 'busy') return;
        const data = new FormData(event.currentTarget);
        const name = String(data.get('business')).trim(),
          address = String(data.get('email')).trim().toLowerCase();
        setState('busy');
        try {
          if (!db) throw new Error();
          const { error } = await db.from('seller_requests').insert({
            name,
            email: address,
            pos_type: String(data.get('other_type') || businessType).trim(),
          });
          setState(error ? 'failed' : 'sent');
        } catch {
          setState('failed');
        }
      }}
    >
      <label>
        {t('Business name', 'ව්‍යාපාරයේ නම')}
        <input
          name="business"
          autoComplete="organization"
          required
          pattern=".*\S.*"
          maxLength={120}
          disabled={state === 'busy'}
        />
      </label>
      <label>
        {t('Email for your invitation', 'ආරාධනාව ලැබිය යුතු ඊමේල් ලිපිනය')}
        <input
          type="email"
          name="email"
          required
          pattern=".+@.+\..+"
          autoComplete="email"
          maxLength={254}
          disabled={state === 'busy'}
        />
      </label>
      <BusinessType
        value={businessType}
        onChange={setBusinessType}
        si={t('en', 'si') === 'si'}
        disabled={state === 'busy'}
      />
      {businessType && (
        <p className="pos-suggested">
          <b>{t('Suggested tools', 'යෝජිත පහසුකම්')}</b>
          <br />
          <SuggestedTools type={businessType} />
        </p>
      )}
      <button type="submit" className="ps-btn" disabled={state === 'busy'}>
        {state === 'busy' ? t('Submitting…', 'යවමින්…') : t('Submit request', 'ඉල්ලීම යවන්න')}
        <ArrowRight size={18} />
      </button>
      {state === 'failed' && (
        <p role="alert">
          {t(
            'Could not submit. Please retry or call 077 570 3481.',
            'යැවීමට නොහැකි වුණා. නැවත උත්සාහ කරන්න හෝ 077 570 3481 අමතන්න.',
          )}
        </p>
      )}
    </form>
  );
}
export function PublicSite({ workspace }: { workspace?: string }) {
  const { pathname } = useLocation();
  const [si, language] = useState(() => localStorage.getItem('site-language') === 'si');
  const [menu, open] = useState(false);
  const t = (en: string, sinhala: string) => (si ? sinhala : en);
  const home = pathname === '/';
  const signup = pathname.replace(/\/+$/, '') === '/signup';
  const links = [
    ['/', t('Home', 'මුල් පිටුව')],
    ['/features', t('Features', 'පහසුකම්')],
    ['/about', t('About us', 'අපි ගැන')],
    ['/contact', t('Contact', 'සම්බන්ධ වන්න')],
  ];
  const title = links.find(([url]) => url === pathname)?.[1] ?? t('Sign up', 'ලියාපදිංචිය');
  useEffect(() => {
    document.title = title + ' | SellerDesk LK by SEO PLUS';
    return () => {
      document.title = 'SellerDesk LK · SEO PLUS';
    };
  }, [title]);
  useEffect(() => {
    open(false);
    window.scrollTo(0, 0);
  }, [pathname]);

  const tools = [
    {
      icon: ShoppingBag,
      name: t('Sales & payments', 'විකුණුම් සහ ගෙවීම්'),
      copy: t(
        'Record a sale, take an advance and see the balance left to collect.',
        'විකුණුමක් සටහන් කර අත්තිකාරම් සහ තව ලැබිය යුතු මුදල් බලන්න.',
      ),
      detail: t(
        'For a LKR 5,000 order with a LKR 2,000 deposit, see the remaining LKR 3,000 when you open the order.',
        'රු. 5,000ක ඇණවුමකට රු. 2,000ක් ගෙවූ විට ඉතිරි රු. 3,000 ඇණවුමෙන්ම බලන්න.',
      ),
    },
    {
      icon: Boxes,
      name: t('Inventory', 'තොග පාලනය'),
      copy: t(
        'Check stock levels, record purchases and track items returned to your shop.',
        'ඉතිරි තොග බලන්න. මිලදී ගැනීම් සහ ආපසු ලැබුණු භාණ්ඩ සටහන් කරන්න.',
      ),
      detail: t(
        'Review stock movements before reordering and find supplier details when you need them.',
        'නැවත ඇණවුම් කිරීමට පෙර තොග වෙනස් වූ හැටි සහ සැපයුම්කරුගේ විස්තර බලන්න.',
      ),
    },
    {
      icon: FileText,
      name: t('Branded invoices', 'ඉන්වොයිස්'),
      copy: t(
        'Give customers an invoice with your own business name, logo and contact details.',
        'ඔබේ ව්‍යාපාරයේ නම, ලාංඡනය සහ දුරකථන අංකය සහිත ඉන්වොයිස් දෙන්න.',
      ),
      detail: t(
        'Save your shop details once in Business settings and use them on each new invoice.',
        'ව්‍යාපාරයේ විස්තර එක් වරක් ඇතුළත් කර අලුත් ඉන්වොයිස් සඳහා භාවිත කරන්න.',
      ),
    },
    {
      icon: BarChart3,
      name: t('Reports', 'වාර්තා'),
      copy: t(
        'Compare sales, payments and expenses to see how your shop is doing.',
        'විකුණුම්, ලැබුණු මුදල් සහ වියදම් සසඳා ව්‍යාපාරයේ තත්ත්වය බලන්න.',
      ),
      detail: t(
        'Pick a date range to review your business for a day, a week or a month.',
        'දිනයන් තෝරා දවසක, සතියක හෝ මාසයක තොරතුරු බලන්න.',
      ),
    },
    {
      icon: Users,
      name: t('Customers', 'පාරිභෝගිකයන්'),
      copy: t(
        'Keep customer details handy and find past orders by name.',
        'පාරිභෝගික විස්තර තබාගෙන නමින් පැරණි ඇණවුම් සොයන්න.',
      ),
      detail: t(
        'Check due dates and outstanding amounts when following up on a payment.',
        'ගෙවීමක් ගැන විමසීමට පෙර නියමිත දිනය හා හිඟ මුදල බලන්න.',
      ),
    },
    {
      icon: Wallet,
      name: t('Cash drawer', 'මුදල් ලාච්චුව'),
      copy: t(
        'Record your opening cash and count the drawer at closing time.',
        'දවස ආරම්භයේ තිබූ මුදල් සටහන් කර අවසානයේ මුදල් ගණන් බලන්න.',
      ),
      detail: t(
        'Compare the cash you counted with the expected amount and review any difference.',
        'බලාපොරොත්තු වූ මුදල සහ ගණන් කළ මුදල අතර වෙනස බලන්න.',
      ),
    },
  ];
  const demo = t('Request a demo', 'ඩෙමෝ එකක් ඉල්ලන්න');
  const join = t('Sign up', 'ලියාපදිංචි වන්න');
  const message = t(
    'Hi SEO PLUS, can I see a SellerDesk LK demo and get the monthly price?',
    'ආයුබෝවන්! SellerDesk LK ඩෙමෝ එකක් බලන්න කැමතියි. මාසික ගාස්තුවත් දැනගන්න පුළුවන්ද?',
  );
  const contact = (
    <a
      className="ps-btn"
      href={whatsapp + encodeURIComponent(message)}
      target="_blank"
      rel="noopener noreferrer"
    >
      <MessageCircle size={20} />
      {t('WhatsApp us', 'WhatsApp පණිවිඩයක් යවන්න')}
    </a>
  );
  const logo = (
    <Link to="/" className="ps-logo" onClick={() => open(false)}>
      <i>
        <Store size={25} />
      </i>
      <span>
        SellerDesk <b>LK</b>
        <small>BY SEO PLUS</small>
      </span>
    </Link>
  );
  const overview = (
    <section className="ps-wrap ps-section">
      <h2>{t('One place to run your shop', 'ඔබේ ව්‍යාපාරයේ වැඩ එකම තැනකින්')}</h2>
      <div className="ps-grid">
        {tools.slice(0, home ? 4 : 6).map(({ icon: Icon, name, copy, detail }) => (
          <article key={name}>
            <i>
              <Icon size={24} />
            </i>
            <h3>{name}</h3>
            <p>{copy}</p>
            {!home && <p>{detail}</p>}
          </article>
        ))}
      </div>
      {home && (
        <Link className="ps-link" to="/features">
          {t('See all features', 'සියලු පහසුකම් බලන්න')} <ArrowRight size={17} />
        </Link>
      )}
    </section>
  );
  const about = (
    <section className="ps-wrap ps-about">
      <div>
        <strong>SEO PLUS</strong>
        <h2>{t('Built for small businesses in Sri Lanka', 'ශ්‍රී ලංකාවේ කුඩා ව්‍යාපාර වෙනුවෙන්')}</h2>
      </div>
      <div>
        <p>
          {t(
            'SEO PLUS built SellerDesk LK for shop owners and online sellers who want to move on from notebooks. A monthly subscription lets you get started without buying an expensive software package upfront.',
            'පොතක ගනුදෙනු ලියන වෙළෙඳසල් හිමියන්ට සහ අන්තර්ජාලයෙන් අලෙවි කරන අයට SEO PLUS අපි SellerDesk LK නිර්මාණය කළා. එකවර විශාල මුදලක් වැය නොකර මාසික ගාස්තුවකින් පටන් ගන්න පුළුවන්.',
          )}
        </p>
        <Link className="ps-link" to={home ? '/about' : '/contact'}>
          {home ? t('About SEO PLUS', 'SEO PLUS ගැන') : demo}
          <ArrowRight size={17} />
        </Link>
      </div>
    </section>
  );
  const steps = (
    <section className="ps-wrap ps-section">
      <h2>{t('How to get started', 'පටන් ගන්නේ කොහොමද?')}</h2>
      <ol>
        {[
          t(
            'Tell SEO PLUS what you sell. Ask for a demo and confirm the monthly fee.',
            'ඔබ අලෙවි කරන දේ අපිට කියන්න. ඩෙමෝ එකක් බලලා මාසික ගාස්තුව තහවුරු කරගන්න.',
          ),
          t(
            'Request an invitation using your business email. Open the invitation and set your password.',
            'ව්‍යාපාරයේ ඊමේල් ලිපිනයට ආරාධනාවක් ඉල්ලන්න. එය විවෘත කර මුරපදයක් සකසන්න.',
          ),
          t(
            'Add your shop details, logo and products. Once your subscription is active, record your first sale.',
            'ඔබේ ව්‍යාපාරයේ විස්තර, ලාංඡනය සහ භාණ්ඩ එකතු කරන්න. සාමාජිකත්වය සක්‍රිය වූ විට පළමු විකුණුම සටහන් කරන්න.',
          ),
        ].map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
      {!signup && (
        <Link to="/signup" className="ps-btn">
          {join}
          <ArrowRight size={18} />
        </Link>
      )}
    </section>
  );

  return (
    <div
      className="ps"
      lang={si ? 'si' : 'en'}
      onKeyDown={(e) => {
        if (e.key === 'Escape') open(false);
      }}
    >
      <header>
        <div className="ps-wrap ps-bar">
          {logo}
          <nav id="site-links" className={menu ? 'ps-open' : ''}>
            {links.map(([url, label]) => (
              <NavLink end key={url} to={url} onClick={() => open(false)}>
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="ps-actions">
            <button
              className="ps-lang"
              onClick={() => {
                localStorage.setItem('site-language', si ? 'en' : 'si');
                language(!si);
              }}
            >
              <Languages size={17} />
              {si ? 'English' : 'සිංහල'}
            </button>
            {workspace ? (
              <Link className="ps-btn" to={workspace}>
                {t('Dashboard', 'පාලක පුවරුව')}
              </Link>
            ) : (
              <>
                <Link to="/login">{t('Log in', 'පිවිසෙන්න')}</Link>
                {!signup && (
                  <Link className="ps-btn" to="/signup">
                    {join}
                    <ArrowRight size={16} />
                  </Link>
                )}
              </>
            )}
            <button
              className="ps-menu"
              aria-label={t('Menu', 'මෙනුව')}
              aria-controls="site-links"
              aria-expanded={menu}
              onClick={() => open(!menu)}
            >
              {menu ? <X /> : <Menu />}
            </button>
          </div>
        </div>
      </header>
      <main>
        {home ? (
          <>
            <section className="ps-hero">
              <div className="ps-wrap ps-split">
                <div>
                  <strong className="ps-label">
                    <span />
                    {t('Point of sale for Sri Lankan businesses', 'ශ්‍රී ලංකාවේ ව්‍යාපාර සඳහා POS පද්ධතියක්')}
                  </strong>
                  <h1>
                    {t('Your shop,', 'ඔබේ ව්‍යාපාරයේ')}
                    <br />
                    <em>{t('under control.', 'වැඩ පහසුවෙන්.')}</em>
                  </h1>
                  <p>
                    {t(
                      'Track sales, manage stock and see who still owes you money. SellerDesk LK brings your daily shop work together in one simple POS system.',
                      'විකුණුම් සටහන් කරන්න, තොග බලන්න, ලැබෙන්න තියෙන මුදල් දැනගන්න. SellerDesk LK සමඟ දවසේ වැඩ එකම තැනකින් කරගන්න.',
                    )}
                  </p>
                  <div className="ps-row">
                    <Link to={workspace || '/signup'} className="ps-btn">
                      {workspace ? t('Open dashboard', 'පාලක පුවරුව') : t('Get started', 'පටන් ගන්න')}{' '}
                      <ArrowRight size={19} />
                    </Link>
                    <Link to="/contact" className="ps-btn ps-outline">
                      <CirclePlay size={19} />
                      {demo}
                    </Link>
                  </div>
                </div>
                <ShopArt />
              </div>
            </section>
            {overview}
            {about}
          </>
        ) : (
          <>
            <section className="ps-hero ps-intro">
              <div className="ps-wrap">
                <strong>SELLERDESK LK &nbsp; / &nbsp; {title}</strong>
                <h1>
                  {signup
                    ? t('Request a seller account', 'ගිණුමක් ඉල්ලන්න')
                    : pathname === '/contact'
                      ? t('Talk to SEO PLUS', 'SEO PLUS අමතන්න')
                      : pathname === '/features'
                        ? t('From first sale to closing time', 'පළමු විකුණුමේ සිට දවස අවසන් වන තුරු')
                        : t('Meet SellerDesk LK', 'SellerDesk LK ගැන දැනගන්න')}
                </h1>
                {(signup || pathname === '/contact') && (
                  <>
                    <p>
                      {signup
                        ? t(
                            'We set up each shop by invitation. Send us your shop name and email to request access.',
                            'ගිණුමක් විවෘත කිරීමට ඔබේ ව්‍යාපාරයේ නම සහ ඊමේල් ලිපිනය අපට එවන්න.',
                          )
                        : t(
                            'Ask for a walkthrough, monthly pricing or help with your shop.',
                            'ඩෙමෝ එකක්, මාසික ගාස්තුව හෝ ඔබේ ගිණුමට උදව් අවශ්‍ය නම් අපව අමතන්න.',
                          )}
                    </p>
                    {signup ? (
                      <InviteRequest t={t} />
                    ) : (
                      <div className="ps-row">
                        {contact}
                        <a
                          className="ps-link"
                          href={'mailto:' + email + '?body=' + encodeURIComponent(message)}
                        >
                          {email}
                        </a>
                      </div>
                    )}
                    <p>
                      <a href="tel:+94775703481">077 570 3481</a> ·{' '}
                      <Link to="/login">{t('Already registered? Log in', 'ගිණුමක් තිබෙනවාද? පිවිසෙන්න')}</Link>
                    </p>
                  </>
                )}
              </div>
            </section>
            {pathname === '/features' && overview}
            {pathname === '/about' && about}
            {steps}
          </>
        )}
        {home && (
          <section className="ps-wrap ps-section">
            <h2>{t('Common questions', 'නිතර අසන ප්‍රශ්න')}</h2>
            {[
              [
                t('How much does it cost?', 'මාසික ගාස්තුව කීයද?'),
                t(
                  'SellerDesk LK is available on a monthly subscription. Contact SEO PLUS for the current price before you sign up.',
                  'SellerDesk LK සඳහා මාසිකව ගෙවන්න පුළුවන්. ලියාපදිංචියට පෙර නවතම ගාස්තුව SEO PLUS වෙතින් විමසන්න.',
                ),
              ],
              [
                t('Can I try a demo first?', 'කලින් ඩෙමෝ එකක් බලන්න පුළුවන්ද?'),
                t(
                  'Yes. Send us a WhatsApp message and tell us which part of your shop you want to see in the demo.',
                  'ඔව්. ඔබට බලන්න අවශ්‍ය පහසුකම් WhatsApp හරහා අපට කියන්න.',
                ),
              ],
              [
                t('How do I create an account?', 'ගිණුමක් හදාගන්නේ කොහොමද?'),
                t(
                  'Choose Sign up to request an invitation. We email a link to set your password once your shop is ready.',
                  'ලියාපදිංචි වන්න තෝරා ආරාධනාවක් ඉල්ලන්න. ගිණුම සූදානම් වූ විට මුරපදය සකසන සබැඳිය ඊමේල් කරනු ලැබේ.',
                ),
              ],
            ].map(([q, a]) => (
              <details key={q}>
                <summary>
                  {q}
                  <ChevronDown size={18} />
                </summary>
                <p>{a}</p>
              </details>
            ))}
            <Link to="/contact" className="ps-link">
              {demo} <ArrowRight size={17} />
            </Link>
          </section>
        )}
      </main>
      <footer>
        <div className="ps-wrap">
          {logo}
          <Link to="/features">{links[1][1]}</Link>
          <Link to="/about">{links[2][1]}</Link>
          <Link to="/contact">{links[3][1]}</Link>
          <Link to="/login">{t('Seller login', 'විකුණුම්කරු පිවිසුම')}</Link>
          <small>© {new Date().getFullYear()} SEO PLUS</small>
        </div>
      </footer>
    </div>
  );
}
