// June in English, Hindi and Spanish. Every fixed line the parent can hear, including the
// safety lines, exists in each language, so an emergency never depends on the model.
// Written by hand (no translation API). Family summaries stay in English.

export type Lang = "en" | "hi" | "es";
export const LANG_KEYS: Lang[] = ["en", "hi", "es"];

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANG_KEYS as string[]).includes(v);
}

/**
 * Conversation Relay settings per language. Hindi and Spanish use Twilio's default ElevenLabs
 * voice for that language and Deepgram nova-3 (twilio.com/docs/voice/conversationrelay/voice-configuration).
 */
export const LANG_META: Record<Lang, { name: string; code: string | null; voice: string | null; say: string }> = {
  en: { name: "English", code: null, voice: null, say: "Polly.Joanna-Neural" },
  hi: { name: "Hindi", code: "hi-IN", voice: "IvLWq57RKibBrqZGpQrC", say: "Polly.Kajal-Neural" },
  es: { name: "Spanish", code: "es-US", voice: "uDhfdG2VwEjWZ4JYzggn", say: "Polly.Lupe-Neural" },
};

export interface Lines {
  crackle: readonly string[];
  nudge: readonly string[];
  lostLine: string;
  timeUp: string;
  modelDown: string;
  optOut: string;
  fillers: readonly string[];
  /** How June says "Of course" before repeating herself (keypad 0 / #). */
  again: string;
}

export const LINES_BY_LANG: Record<Lang, Lines> = {
  en: {
    crackle: [
      "Sorry, the line went a bit crackly just then. Could you say that again?",
      "I'm sorry, I only caught part of that. Would you say it once more for me?",
      "This line is playing up. One more time, nice and slowly?",
    ],
    nudge: ["Take your time, I'm still here.", "Are you still there? It's June, from Porchlight."],
    lostLine: "I think we've lost each other. Never mind, I'll try again another time. Take care now.",
    timeUp: "I'd better let you get on with your day now. It was lovely talking with you. Take care, goodbye.",
    modelDown: "Sorry, I lost my train of thought for a moment. What were you saying?",
    optOut:
      "Of course. I won't ring you again, and I'll let your family know you asked me to stop. Take good care of yourself. Goodbye.",
    fillers: ["Mm. ", "Ah. ", "Oh, I see. ", "Right. "],
    again: "Of course.",
  },
  hi: {
    crackle: [
      "माफ़ कीजिए, लाइन थोड़ी खराब हो गई। क्या आप फिर से बोलेंगे?",
      "माफ़ कीजिए, मैं पूरा नहीं सुन पाई। एक बार और बताइए?",
      "लाइन में दिक्कत आ रही है। एक बार फिर, धीरे-धीरे?",
    ],
    nudge: ["आराम से, मैं यहीं हूँ।", "क्या आप वहाँ हैं? मैं जून, पोर्चलाइट से।"],
    lostLine: "लगता है लाइन कट गई। कोई बात नहीं, मैं बाद में फिर फ़ोन करूँगी। अपना ध्यान रखिए।",
    timeUp: "अब मैं आपको और नहीं रोकूँगी। आपसे बात करके बहुत अच्छा लगा। अपना ध्यान रखिए, नमस्ते।",
    modelDown: "माफ़ कीजिए, एक पल को बात मेरे दिमाग़ से निकल गई। आप क्या कह रहे थे?",
    optOut: "ज़रूर। मैं अब फ़ोन नहीं करूँगी, और आपके परिवार को बता दूँगी कि आपने मना किया है। अपना ध्यान रखिए। नमस्ते।",
    fillers: ["हम्म। ", "अच्छा। ", "हाँ। ", "जी। "],
    again: "ज़रूर।",
  },
  es: {
    crackle: [
      "Perdón, la línea se cortó un poco. ¿Me lo repite, por favor?",
      "Disculpe, solo entendí una parte. ¿Me lo dice otra vez?",
      "La línea está fallando. ¿Una vez más, despacito?",
    ],
    nudge: ["Tómese su tiempo, aquí sigo.", "¿Sigue ahí? Soy June, de Porchlight."],
    lostLine: "Creo que se cortó la llamada. No se preocupe, le llamo en otro momento. Cuídese mucho.",
    timeUp: "Bueno, ya no le quito más tiempo. Me encantó hablar con usted. Cuídese mucho, adiós.",
    modelDown: "Perdón, perdí el hilo un momento. ¿Qué me decía?",
    optOut:
      "Por supuesto. No volveré a llamarle, y le avisaré a su familia que me pidió que dejara de llamar. Cuídese mucho. Adiós.",
    fillers: ["Mm. ", "Ah. ", "Ya veo. ", "Claro. "],
    again: "Claro.",
  },
};

export function greetingIn(
  lang: Lang,
  p: { parentName: string; familyName: string; calls: number; opener: string | null },
  direction: "out" | "in",
): string {
  const { parentName: n, familyName: f } = p;
  if (lang === "hi") {
    if (direction === "in")
      return `नमस्ते ${n} जी, मैं जून बोल रही हूँ। आपकी आवाज़ सुनकर बहुत अच्छा लगा। थोड़ी बात करनी है, या ${f} को कोई संदेश देना है?`;
    if (p.calls === 0)
      return `नमस्ते ${n} जी! मैं जून हूँ, रोज़ की बातचीत वाली कॉल, जो ${f} ने आपके लिए शुरू की है। मैं एक ऑटोमैटिक आवाज़ हूँ, बस थोड़ी गपशप के लिए। आज आप कैसे हैं?`;
    return `नमस्ते ${n} जी, मैं जून, फिर से हमारी रोज़ की बातचीत के लिए।${p.opener ? ` ${p.opener}` : " आज आप कैसे हैं?"}`;
  }
  if (lang === "es") {
    if (direction === "in")
      return `Hola, ${n}, soy June. ¡Qué gusto oírle! ¿Quiere charlar un rato, o le paso un mensaje a ${f}?`;
    if (p.calls === 0)
      return `¡Hola, ${n}! Soy June, la llamada diaria que ${f} preparó para usted. Soy una voz automática, solo para charlar un ratito. ¿Cómo está hoy?`;
    return `Hola, ${n}, soy June otra vez, para nuestra charlita.${p.opener ? ` ${p.opener}` : " ¿Cómo está hoy?"}`;
  }
  if (direction === "in")
    return `Hello ${n}, it's June. How lovely to hear from you. Would you like a chat, or shall I pass a message on to ${f}?`;
  if (p.calls === 0)
    return `Hello ${n}! This is June, the daily check-in call ${f} set up for you. I'm an automated voice, just here for a little chat. How are you today?`;
  return `Hello ${n}, it's June again, for our little chat.${p.opener ? ` ${p.opener}` : " How are you today?"}`;
}

export interface SafetyArgs {
  name: string;
  family: string;
  emergency: string;
  /** Country calling code, e.g. "1", "44", "91". */
  cc: string;
  /** End by offering to ring the family now, instead of asking if they are safe. */
  offer: boolean;
}

/** The line June says at once on an emergency flag. Fixed text: no model, no medical advice. */
export function safetyIn(lang: Lang, distress: boolean, a: SafetyArgs): string {
  const { name: n, family: f, emergency: e } = a;
  if (lang === "hi") {
    if (distress) {
      const crisis = a.cc === "91" ? " या 14416 पर, टेली-मानस हेल्पलाइन" : a.cc === "1" ? " या 988 पर, क्राइसिस लाइन" : "";
      const end = a.offer ? `क्या मैं अभी ${f} को फ़ोन करके इसी कॉल पर जोड़ दूँ?` : "क्या कोई आपके पास है?";
      return `${n} जी, आपने मुझे बताया, इसकी मुझे बहुत ख़ुशी है, और आप बहुत मायने रखते हैं। अगर आपको लगे कि आप ख़ुद को नुकसान पहुँचा सकते हैं, तो अभी ${e} पर कॉल कीजिए${crisis}। मैं ${f} को बता रही हूँ कि आज उन्हें आपके पास होना चाहिए। ${end}`;
    }
    const end = a.offer ? `क्या मैं अभी ${f} को फ़ोन करके इसी कॉल पर जोड़ दूँ?` : "क्या आप अभी सुरक्षित हैं?";
    return `${n} जी, यह सुनकर मुझे चिंता हो रही है। अगर आपको चोट लगी है, या यह अभी हो रहा है, तो फ़ोन रखकर तुरंत ${e} पर कॉल कीजिए। मैं ${f} के लिए इसे अभी ज़रूरी बता रही हूँ। ${end}`;
  }
  if (lang === "es") {
    const offer = `¿Quiere que llame a ${f} ahora mismo y le ponga en la línea con nosotros?`;
    if (distress) {
      const crisis = a.cc === "1" ? " o al 988, la línea de crisis" : "";
      return `${n}, me alegra mucho que me lo haya contado, y usted importa muchísimo. Si siente que podría hacerse daño, llame al ${e}${crisis} ahora mismo. Le aviso a ${f} que le necesita hoy. ${a.offer ? offer : "¿Hay alguien cerca de usted?"}`;
    }
    return `${n}, eso me preocupa. Si se lastimó, o está pasando ahora mismo, cuelgue y llame al ${e} enseguida. Lo marco como urgente para ${f} ahora mismo. ${a.offer ? offer : "¿Está a salvo en este momento?"}`;
  }
  const offer = `Would you like me to ring ${f} right now and put them on the line with us?`;
  if (distress) {
    const crisis = a.cc === "1" ? " or 988, the crisis line" : "";
    return `${n}, I'm really glad you told me, and you matter a great deal. If you feel you might act on it, please call ${e}${crisis} right now. I'm letting ${f} know you need them today. ${a.offer ? offer : "Is someone near you?"}`;
  }
  return `${n}, I'm worried about that. If you're hurt, or it's happening right now, please hang up and call ${e} straight away. I'm marking this urgent for ${f} now. ${a.offer ? offer : "Are you safe at the moment?"}`;
}

/** What June says around the family bridge, in the parent's language. */
export function bridgeLines(lang: Lang, family: string, emergency: string) {
  const f = family;
  const e = emergency;
  if (lang === "hi")
    return {
      dialing: `ठीक है, मैं अभी ${f} को फ़ोन कर रही हूँ। लाइन पर बने रहिए, जुड़ते समय एक छोटा सा संदेश सुनाई देगा।`,
      failed: `अभी ${f} से बात नहीं हो पाई, लेकिन इसे ज़रूरी बता दिया है। अगर चोट लगी है, तो ${e} पर कॉल कीजिए।`,
      connecting: `आपको ${f} से जोड़ रही हूँ। कृपया लाइन पर बने रहिए।`,
      hold: "आपके परिवार को फ़ोन लग रहा है। कृपया लाइन पर बने रहिए।",
      rescue: `अभी ${f} से संपर्क नहीं हो पाया। इसे ज़रूरी बता दिया गया है, वे जल्द देखेंगे। अगर चोट लगी है, तो ${e} पर कॉल कीजिए। नमस्ते।`,
      askAgain: `क्या मैं ${f} को अभी फ़ोन करूँ? हाँ या ना कहिए।`,
    };
  if (lang === "es")
    return {
      dialing: `Muy bien, estoy llamando a ${f} ahora. Quédese en la línea conmigo, oirá un mensajito mientras conecta.`,
      failed: `No pude comunicarme con ${f} ahora, pero ya está marcado como urgente. Si se lastimó, llame al ${e}.`,
      connecting: `Le comunico con ${f}. Por favor, no cuelgue.`,
      hold: "Sigo llamando a su familia. Por favor, no cuelgue.",
      rescue: `No pude localizar a ${f} ahora. Está marcado como urgente y lo verá pronto. Si se lastimó, llame al ${e}. Adiós.`,
      askAgain: `¿Quiere que llame a ${f} ahora? Dígame sí o no.`,
    };
  return {
    dialing: `Right, I'm ringing ${f} now. Stay on the line with me, you'll hear a short message while it connects.`,
    failed: `I couldn't get through to ${f} just now, but it's marked urgent. If you're hurt, please call ${e}.`,
    connecting: `Connecting you to ${f} now. Please stay on the line.`,
    hold: "Still ringing your family. Please stay on the line.",
    rescue: `I couldn't reach ${f} just now. It's marked urgent, and they'll see it soon. If you're hurt, please call ${e}. Goodbye.`,
    askAgain: `Shall I ring ${f} now? Just say yes or no.`,
  };
}

const NO = /\b(no|nope|nah|don'?t|do not|not now|no thanks)\b|नहीं|मत(?:\s|[।,.!?]|$)|(?:^|\s)ना(?:\s|[।,.!?]|$)/iu;
const YES =
  /\b(yes|yeah|yep|yup|please|ok(?:ay)?|sure|go ahead|do it|call (?:her|him|them)|claro|por favor|ll[aá]mel[oa]|h[aá]galo)\b|(?:^|\s)s[ií](?:\s|[,.!?]|$)|हाँ|हां|ठीक है|कर दो|कर दीजिए|कीजिए|बुला/iu;

/** The parent's answer to "shall I ring them now?": yes, no, or unclear. */
export function consent(utterance: string): "yes" | "no" | null {
  if (NO.test(utterance)) return "no";
  if (YES.test(utterance)) return "yes";
  return null;
}
