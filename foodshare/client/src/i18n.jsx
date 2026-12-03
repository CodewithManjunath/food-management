import { createContext, useCallback, useContext, useState } from 'react';

const DICT = {
  en: {
    nav_map: 'Map', nav_post: 'Post', nav_events: 'Events', nav_give: 'Give', nav_admin: 'Admin', nav_me: 'Me', nav_login: 'Login',
    hero_badge: 'Live Food Rescue Network',
    hero_title: 'Rescue surplus food before it goes to waste',
    hero_sub: 'Connecting donors, verified NGOs, and local volunteers in real time.',
    cta_share: 'Share Surplus Food', cta_join: 'Join the Rescue', cta_give: 'Support an NGO',
    community_eyebrow: 'A little help goes a long way',
    community_title: 'Good food brings us together',
    community_subtitle: 'Meet the neighbors turning extra meals into everyday kindness.',
    community_donor_title: 'Food donors',
    community_donor_copy: 'Have good food to spare? Share it with someone nearby who needs it.',
    community_donor_action: 'Join as a donor',
    community_ngo_title: 'Local NGOs',
    community_ngo_copy: 'Help trusted community groups get nourishing food to more families.',
    community_ngo_action: 'Support an NGO',
    community_volunteer_title: 'Kind volunteers',
    community_volunteer_copy: 'A little time and a helping hand can get a meal where it matters.',
    community_volunteer_action: 'Explore nearby',
    f_all: 'All', f_food: 'Food', f_need: 'Needs', f_event: 'Events',
    st_meals: 'meals saved', st_ngos: 'verified NGOs', st_helpers: 'volunteers', st_raised: 'raised',
    lg_food: 'Food', lg_need: 'Need', lg_event: 'Event', lg_ngo: 'NGO drop-off',
    search_ph: 'Search dishes, NGOs, landmarks…',
    sort_urgent: 'Expiring soon', sort_nearest: 'Nearest', sort_new: 'Newest',
    km_away: '{km} km away',
    empty_posts: 'Nothing matching right now. Be the first to share!',
    expired: 'Expired', approx: 'Exact address revealed after claim',
    s_open: 'Open', s_claimed: 'Claimed', s_picked_up: 'On the way', s_delivered: 'Delivered', s_cancelled: 'Cancelled',
    a_claim: 'Claim', a_help: 'I can help', a_deliver: "I'll deliver", a_picked: 'Picked up',
    a_delivered: 'Delivered', a_cancel: 'Cancel', a_login: 'Login to help',
    dir_pickup: 'Pickup route', dir_dropoff: 'Drop-off route',
    alerts: 'Alerts', no_alerts: 'No alerts yet', mark_read: 'All marked as read',
    n_new_food: 'New food nearby: {title} ({qty} servings)',
    n_claimed: 'Your post “{title}” was claimed',
    n_delivery_needed: 'Delivery needed nearby: {title}',
    n_volunteer_in: 'A volunteer will deliver “{title}”',
    n_picked_up: '“{title}” is on the way',
    n_delivered: '“{title}” was delivered 🎉',
    n_cancelled: '“{title}” was cancelled',
    n_account_approved: 'Your account is verified ✔️',
    n_account_rejected: 'Your account was not approved',
    n_event_approved: 'Event “{title}” is approved 🎉',
    n_event_rejected: 'Event “{title}” was not approved',
    safety_pledge: 'I confirm this food is fresh, hygienically packed, and safe to consume',
    meals_impact: 'Funds approx. {n} warm meals',
  },
  hi: {
    nav_map: 'नक्शा', nav_post: 'पोस्ट', nav_events: 'कार्यक्रम', nav_give: 'दान', nav_admin: 'एडमिन', nav_me: 'मैं', nav_login: 'लॉगिन',
    hero_badge: 'लाइव भोजन बचाव नेटवर्क',
    hero_title: 'बचे हुए खाने को बर्बाद होने से पहले बचाएं',
    hero_sub: 'दाता, सत्यापित एनजीओ और स्वयंसेवक अब रीयल-टाइम में जुड़े हैं।',
    cta_share: 'खाना साझा करें', cta_join: 'अभियान से जुड़ें', cta_give: 'एनजीओ को सहयोग दें',
    f_all: 'सभी', f_food: 'खाना', f_need: 'ज़रूरत', f_event: 'कार्यक्रम',
    st_meals: 'भोजन बचाए', st_ngos: 'सत्यापित एनजीओ', st_helpers: 'स्वयंसेवक', st_raised: 'जुटाए',
    lg_food: 'खाना', lg_need: 'ज़रूरत', lg_event: 'कार्यक्रम', lg_ngo: 'एनजीओ ठिकाना',
    search_ph: 'भोजन, एनजीओ या स्थान खोजें…',
    sort_urgent: 'जल्द समाप्त', sort_nearest: 'सबसे पास', sort_new: 'नवीनतम',
    km_away: '{km} किमी दूर',
    empty_posts: 'अभी कुछ नहीं मिला। पहली पोस्ट आप करें!',
    expired: 'समाप्त', approx: 'सही पता बुक करने के बाद दिखेगा',
    s_open: 'खुला', s_claimed: 'बुक', s_picked_up: 'रास्ते में', s_delivered: 'पहुँचा', s_cancelled: 'रद्द',
    a_claim: 'लें', a_help: 'मैं मदद करूँगा', a_deliver: 'मैं पहुँचाऊँगा', a_picked: 'उठा लिया',
    a_delivered: 'पहुँचा दिया', a_cancel: 'रद्द करें', a_login: 'मदद के लिए लॉगिन',
    dir_pickup: 'पिकअप रास्ता', dir_dropoff: 'ड्रॉप-ऑफ़ रास्ता',
    alerts: 'सूचनाएँ', no_alerts: 'अभी कोई सूचना नहीं', mark_read: 'सब पढ़ी हुई हैं',
    n_new_food: 'पास में नया खाना: {title} ({qty} भोजन)',
    n_claimed: 'आपकी पोस्ट “{title}” बुक हो गई',
    n_delivery_needed: 'पास में डिलीवरी चाहिए: {title}',
    n_volunteer_in: 'स्वयंसेवक “{title}” पहुँचाएगा',
    n_picked_up: '“{title}” रास्ते में है',
    n_delivered: '“{title}” पहुँच गया 🎉',
    n_cancelled: '“{title}” रद्द हो गया',
    n_account_approved: 'आपका खाता सत्यापित हो गया ✔️',
    n_account_rejected: 'आपका खाता मंज़ूर नहीं हुआ',
    n_event_approved: 'कार्यक्रम “{title}” मंज़ूर हुआ 🎉',
    n_event_rejected: 'कार्यक्रम “{title}” मंज़ूर नहीं हुआ',
    safety_pledge: 'मैं पुष्टि करता हूँ कि यह खाना ताज़ा, स्वच्छ पैक और खाने के लिए सुरक्षित है',
    meals_impact: 'लगभग {n} गरम भोजन में मदद',
  },
  kn: {
    nav_map: 'ನಕ್ಷೆ', nav_post: 'ಪೋಸ್ಟ್', nav_events: 'ಕಾರ್ಯಕ್ರಮ', nav_give: 'ದಾನ', nav_admin: 'ಅಡ್ಮಿನ್', nav_me: 'ನಾನು', nav_login: 'ಲಾಗಿನ್',
    hero_badge: 'ಲೈವ್ ಆಹಾರ ರಕ್ಷಣಾ ಜಾಲ',
    hero_title: 'ಉಳಿದ ಆಹಾರ ವ್ಯರ್ಥವಾಗುವ ಮುನ್ನವೇ ಹಂಚಿ',
    hero_sub: 'ದಾನಿಗಳು, ಪರಿಶೀಲಿಸಿದ ಎನ್‌ಜಿಒಗಳು ಮತ್ತು ಸ್ವಯಂಸೇವಕರನ್ನು ತಕ್ಷಣ ಸಂಪರ್ಕಿಸುತ್ತದೆ.',
    cta_share: 'ಆಹಾರ ಹಂಚಿಕೊಳ್ಳಿ', cta_join: 'ಸೇವೆಗೆ ಸೇರಿ', cta_give: 'ಎನ್‌ಜಿಒಗೆ ನೆರವಾಗಿ',
    f_all: 'ಎಲ್ಲಾ', f_food: 'ಆಹಾರ', f_need: 'ಅಗತ್ಯ', f_event: 'ಕಾರ್ಯಕ್ರಮ',
    st_meals: 'ಉಳಿಸಿದ ಊಟ', st_ngos: 'ಎನ್‌ಜಿಒಗಳು', st_helpers: 'ಸ್ವಯಂಸೇವಕರು', st_raised: 'ಸಂಗ್ರಹ',
    lg_food: 'ಆಹಾರ', lg_need: 'ಅಗತ್ಯ', lg_event: 'ಕಾರ್ಯಕ್ರಮ', lg_ngo: 'ಎನ್‌ಜಿಒ ಸ್ಥಳ',
    search_ph: 'ಆಹಾರ, ಎನ್‌ಜಿಒ, ಸ್ಥಳ ಹುಡುಕಿ…',
    sort_urgent: 'ಶೀಘ್ರ ಮುಗಿಯುವ', sort_nearest: 'ಹತ್ತಿರದ', sort_new: 'ಹೊಸದು',
    km_away: '{km} ಕಿ.ಮೀ ದೂರ',
    empty_posts: 'ಇನ್ನೂ ಏನೂ ಸಿಕ್ಕಿಲ್ಲ. ಮೊದಲ ಪೋಸ್ಟ್ ನಿಮ್ಮದಾಗಲಿ!',
    expired: 'ಮುಗಿದಿದೆ', approx: 'ನಿಖರ ವಿಳಾಸ ಬುಕ್ ಮಾಡಿದ ನಂತರ ಕಾಣುತ್ತದೆ',
    s_open: 'ತೆರೆದಿದೆ', s_claimed: 'ಬುಕ್ ಆಗಿದೆ', s_picked_up: 'ದಾರಿಯಲ್ಲಿದೆ', s_delivered: 'ತಲುಪಿದೆ', s_cancelled: 'ರದ್ದು',
    a_claim: 'ತೆಗೆದುಕೊಳ್ಳಿ', a_help: 'ನಾನು ಸಹಾಯ ಮಾಡುತ್ತೇನೆ', a_deliver: 'ನಾನು ತಲುಪಿಸುತ್ತೇನೆ', a_picked: 'ತೆಗೆದುಕೊಂಡೆ',
    a_delivered: 'ತಲುಪಿಸಿದೆ', a_cancel: 'ರದ್ದುಮಾಡಿ', a_login: 'ಸಹಾಯಕ್ಕೆ ಲಾಗಿನ್',
    dir_pickup: 'ಪಿಕಪ್ ಮಾರ್ಗ', dir_dropoff: 'ತಲುಪಿಸುವ ಮಾರ್ಗ',
    alerts: 'ಅಲರ್ಟ್‌ಗಳು', no_alerts: 'ಇನ್ನೂ ಅಲರ್ಟ್‌ಗಳಿಲ್ಲ', mark_read: 'ಎಲ್ಲವೂ ಓದಲಾಗಿದೆ',
    n_new_food: 'ಹತ್ತಿರದಲ್ಲಿ ಹೊಸ ಆಹಾರ: {title} ({qty} ಊಟ)',
    n_claimed: 'ನಿಮ್ಮ ಪೋಸ್ಟ್ “{title}” ಬುಕ್ ಆಗಿದೆ',
    n_delivery_needed: 'ಹತ್ತಿರದಲ್ಲಿ ಡೆಲಿವರಿ ಬೇಕು: {title}',
    n_volunteer_in: 'ಸ್ವಯಂಸೇವಕರು “{title}” ತಲುಪಿಸುತ್ತಾರೆ',
    n_picked_up: '“{title}” ದಾರಿಯಲ್ಲಿದೆ',
    n_delivered: '“{title}” ತಲುಪಿದೆ 🎉',
    n_cancelled: '“{title}” ರದ್ದಾಗಿದೆ',
    n_account_approved: 'ನಿಮ್ಮ ಖಾತೆ ಪರಿಶೀಲನೆಯಾಗಿದೆ ✔️',
    n_account_rejected: 'ನಿಮ್ಮ ಖಾತೆ ಅನುಮೋದನೆಯಾಗಿಲ್ಲ',
    n_event_approved: 'ಕಾರ್ಯಕ್ರಮ “{title}” ಅನುಮೋದನೆಯಾಗಿದೆ 🎉',
    n_event_rejected: 'ಕಾರ್ಯಕ್ರಮ “{title}” ಅನುಮೋದನೆಯಾಗಿಲ್ಲ',
    safety_pledge: 'ಈ ಆಹಾರ ತಾಜಾ, ಸ್ವಚ್ಛವಾಗಿ ಪ್ಯಾಕ್ ಮಾಡಲ್ಪಟ್ಟಿದೆ ಮತ್ತು ಸುರಕ್ಷಿತವಾಗಿದೆ ಎಂದು ದೃಢೀಕರಿಸುತ್ತೇನೆ',
    meals_impact: 'ಸುಮಾರು {n} ಬಿಸಿ ಊಟಗಳಿಗೆ ನೆರವಾಗುತ್ತದೆ',
  },
};

const Ctx = createContext(null);
export const useT = () => useContext(Ctx);

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    const l = localStorage.getItem('lang');
    return DICT[l] ? l : 'en';
  });
  const setLang = (l) => {
    localStorage.setItem('lang', l);
    document.documentElement.lang = l;
    setLangState(l);
  };
  const t = useCallback(
    (key, vars = {}) =>
      (DICT[lang][key] ?? DICT.en[key] ?? key).replace(/\{(\w+)\}/g, (_, v) => vars[v] ?? ''),
    [lang]
  );
  return <Ctx.Provider value={{ t, lang, setLang }}>{children}</Ctx.Provider>;
}
