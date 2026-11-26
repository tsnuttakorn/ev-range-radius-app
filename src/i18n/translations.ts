export type AppLanguage = 'en' | 'th';

export const appTranslations = {
  en: {
    onboarding: {
      skip: 'Skip',
      continue: 'Continue',
      getStarted: 'Get Started',
      steps: [
        {
          title: 'See Your True\nEV Range',
          subtitle:
            'Live road-network radius calibrated to your EV, driving mode (City, Mixed, Highway), and A/C usage.',
        },
        {
          title: 'Plan Trips\nWithout Anxiety',
          subtitle:
            'Search any destination or long-press the map to compare routes with same-lane DC fast chargers.',
        },
        {
          title: 'Glanceable\nLive Telemetry',
          subtitle:
            'Swipe the bottom sheet up or down anytime, track stops on Dynamic Island, or switch to Car Mode.',
        },
      ],
    },
    location: {
      deniedTitle: 'Location Access Needed',
      welcomeTitle: 'Welcome to Kilow',
      deniedBody:
        'Location access is currently off. Please enable it in Settings so we can calculate real road-network range and find chargers along your route.',
      welcomeBody:
        'Enable your location to see your live EV driving radius on real roads and discover fast chargers along every trip.',
      openSettings: 'Open Settings',
      allowLocation: 'Enable Location',
      continueWithout: 'Continue with Bangkok Default',
    },
    home: {
      searchPlaceholder: 'Where would you like to go?',
      searchHint: 'Search a destination, or close this and long-press anywhere on the map.',
      fromLabel: 'From',
      currentLocation: 'Current Location',
      allChargers: 'All Chargers',
      dcFast: 'DC Fast',
      ac: 'AC',
      suggestedPlan: 'Suggested Plan',
      findingRoute: 'Finding the fastest EV route & chargers...',
    },
    range: {
      safeRange: 'SAFE RANGE',
      usableEnergy: 'Usable Energy',
      fullChargeSafe: 'Full-Charge Safe',
      peakCharge: 'Peak Charge',
      drivingMode: 'Driving Mode',
      city: 'City',
      mixed: 'Mixed',
      highway: 'Highway',
      batteryLevel: 'Battery Level',
      airConditioning: 'Air Conditioning',
      preferredProviders: 'Preferred Providers',
      allNetworks: 'All Networks',
      any: 'Any',
    },
    bug: {
      title: 'Report Bug & Feedback',
      category: 'CATEGORY',
      whatHappened: 'WHAT HAPPENED?',
      placeholder: 'Describe the bug, wrong charger info, or range feedback...',
      diagnostics: 'Attached Diagnostics',
      shareCopy: 'Share / Copy Report',
      sendEmail: 'Send via Email',
      categories: {
        bug: 'Bug',
        range: 'Range Accuracy',
        charger: 'Charger Data',
        idea: 'Suggestion',
      },
    },
  },
  th: {
    onboarding: {
      skip: 'ข้าม',
      continue: 'ถัดไป',
      getStarted: 'เริ่มใช้งาน',
      steps: [
        {
          title: 'เห็นระยะทาง EV\nที่ขับได้จริง',
          subtitle:
            'คำนวณรัศมีบนถนนจริงตามรุ่นรถ โหมดขับขี่ (ในเมือง ผสม ทางด่วน) และการเปิดแอร์',
        },
        {
          title: 'วางแผนเดินทาง\nไม่ต้องลุ้นแบตหมด',
          subtitle:
            'ค้นหาปลายทางหรือกดค้างบนแผนที่ เพื่อเทียบเส้นทางพร้อมสถานีชาร์จ DC ฝั่งเดียวกัน',
        },
        {
          title: 'ดูสถานะสด\nได้ทุกที่ทุกเวลา',
          subtitle:
            'ปัดการ์ดด้านล่างขึ้นลง ติดตามผ่าน Dynamic Island หรือสลับเป็นโหมด CarPlay ได้ทันที',
        },
      ],
    },
    location: {
      deniedTitle: 'ต้องเปิดสิทธิ์เข้าถึงตำแหน่ง',
      welcomeTitle: 'ยินดีต้อนรับสู่ Kilow',
      deniedBody:
        'ตอนนี้สิทธิ์ตำแหน่งถูกปิดอยู่ กรุณาเปิดใน Settings เพื่อคำนวณรัศมีบนถนนจริงและค้นหาสถานีชาร์จตามเส้นทาง',
      welcomeBody:
        'เปิดใช้งานตำแหน่งเพื่อดูรัศมีขับขี่จริงของรถ EV บนแผนที่และค้นหาสถานีชาร์จเร็วใกล้คุณ',
      openSettings: 'เปิด Settings',
      allowLocation: 'อนุญาตตำแหน่ง',
      continueWithout: 'ใช้งานต่อด้วยพิกัดกรุงเทพฯ',
    },
    home: {
      searchPlaceholder: 'คุณต้องการไปที่ไหน?',
      searchHint: 'ค้นหาจุดหมาย หรือปิดหน้านี้แล้วกดค้างบนแผนที่เพื่อปักหมุด',
      fromLabel: 'จาก',
      currentLocation: 'ตำแหน่งปัจจุบัน',
      allChargers: 'ทุกหัวชาร์จ',
      dcFast: 'DC ชาร์จเร็ว',
      ac: 'AC ทั่วไป',
      suggestedPlan: 'เส้นทางแนะนำ',
      findingRoute: 'กำลังคำนวณเส้นทางและจุดชาร์จที่เร็วที่สุด...',
    },
    range: {
      safeRange: 'ระยะปลอดภัย',
      usableEnergy: 'พลังงานที่ใช้ได้',
      fullChargeSafe: 'ระยะปลอดภัยเต็มถัง',
      peakCharge: 'ชาร์จสูงสุด',
      drivingMode: 'โหมดขับขี่',
      city: 'ในเมือง',
      mixed: 'ผสม',
      highway: 'ทางด่วน',
      batteryLevel: 'ระดับแบตเตอรี่',
      airConditioning: 'เครื่องปรับอากาศ (แอร์)',
      preferredProviders: 'เครือข่ายที่ชอบ',
      allNetworks: 'ทุกเครือข่าย',
      any: 'ทั้งหมด',
    },
    bug: {
      title: 'แจ้งปัญหา & ข้อเสนอแนะ',
      category: 'หมวดหมู่',
      whatHappened: 'พบปัญหาอะไรบ้าง?',
      placeholder: 'อธิบายอาการบั๊ก ข้อมูลสถานีไม่ตรง หรือข้อเสนอแนะ...',
      diagnostics: 'ข้อมูลระบบที่แนบอัตโนมัติ',
      shareCopy: 'แชร์ / คัดลอกรายงาน',
      sendEmail: 'ส่งผ่าน Email',
      categories: {
        bug: 'แจ้งบั๊ก',
        range: 'ความแม่นยำระยะทาง',
        charger: 'ข้อมูลสถานีชาร์จ',
        idea: 'เสนอฟีเจอร์',
      },
    },
  },
} as const;
