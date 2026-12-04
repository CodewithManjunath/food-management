export type Locale = "en" | "hi" | "kn";

const messages = {
  en: {
    app: "GoodFood",
    tagline: "Rescue food. Nourish communities.",
    map: "Explore",
    events: "Events",
    give: "Give food",
    login: "Log in",
    donate: "Share food",
    request: "Request food",
    impact: "Community impact",
    nearby: "Food near you",
  },
  hi: {
    app: "GoodFood",
    tagline: "खाना बचाएं। समुदाय को पोषण दें।",
    map: "खोजें",
    events: "कार्यक्रम",
    give: "खाना दें",
    login: "लॉग इन",
    donate: "खाना साझा करें",
    request: "खाना अनुरोध करें",
    impact: "सामुदायिक प्रभाव",
    nearby: "आपके पास भोजन",
  },
  kn: {
    app: "GoodFood",
    tagline: "ಆಹಾರ ಉಳಿಸಿ. ಸಮುದಾಯವನ್ನು ಪೋಷಿಸಿ.",
    map: "ಅನ್ವೇಷಿಸಿ",
    events: "ಕಾರ್ಯಕ್ರಮಗಳು",
    give: "ಆಹಾರ ನೀಡಿ",
    login: "ಲಾಗಿನ್",
    donate: "ಆಹಾರ ಹಂಚಿಕೊಳ್ಳಿ",
    request: "ಆಹಾರ ವಿನಂತಿಸಿ",
    impact: "ಸಮುದಾಯದ ಪರಿಣಾಮ",
    nearby: "ನಿಮ್ಮ ಹತ್ತಿರದ ಆಹಾರ",
  },
} as const;

export function translate(locale: Locale, key: keyof typeof messages.en) {
  return messages[locale][key];
}
