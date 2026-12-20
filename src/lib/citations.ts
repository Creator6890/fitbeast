// Static, verifiable guideline references surfaced next to findings and actions.
export interface Ref {
  id: string;
  short: string;
  text: string;
  url: string;
}

export const REFS: Record<string, Ref> = {
  who2020: {
    id: 'who2020',
    short: 'WHO 2020 activity guidelines',
    text: 'World Health Organization. WHO guidelines on physical activity and sedentary behaviour (2020): adults should do 150–300 min of moderate (or 75–150 min vigorous) aerobic activity per week, plus muscle-strengthening activity on 2+ days per week.',
    url: 'https://www.who.int/publications/i/item/9789240015128',
  },
  aha: {
    id: 'aha',
    short: 'AHA physical activity',
    text: 'American Heart Association. Recommendations for Physical Activity in Adults: at least 150 minutes of moderate-intensity aerobic activity per week, spread across the week, plus strength training.',
    url: 'https://www.heart.org/en/healthy-living/fitness/fitness-basics/aha-recs-for-physical-activity-in-adults',
  },
  steps: {
    id: 'steps',
    short: 'Paluch et al., Lancet Public Health 2022',
    text: 'Paluch AE et al. Daily steps and all-cause mortality: a meta-analysis of 15 international cohorts. Lancet Public Health 2022;7(3):e219–e228. Mortality risk reductions plateau around 6,000–8,000 steps/day for adults 60+, and 8,000–10,000 for adults under 60.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/35247352/',
  },
  sleep: {
    id: 'sleep',
    short: 'AASM/SRS sleep duration consensus',
    text: 'Consensus Conference Panel. Recommended Amount of Sleep for a Healthy Adult: A Joint Consensus Statement of the American Academy of Sleep Medicine and Sleep Research Society (2015): 7 or more hours per night for adults 18–60.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/26039963/',
  },
  friend: {
    id: 'friend',
    short: 'FRIEND VO2max norms, Kaminsky et al. 2015',
    text: 'Kaminsky LA et al. Reference Standards for Cardiorespiratory Fitness Measured With Cardiopulmonary Exercise Testing: Data From the Fitness Registry and the Importance of Exercise National Database (FRIEND). Mayo Clin Proc 2015;90(11):1515–1523.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/26455884/',
  },
  crf: {
    id: 'crf',
    short: 'Mandsager et al., JAMA Netw Open 2018',
    text: 'Mandsager K et al. Association of Cardiorespiratory Fitness With Long-term Mortality Among Adults Undergoing Exercise Treadmill Testing. JAMA Netw Open 2018;1(6):e183605. Low cardiorespiratory fitness carried a risk comparable to or greater than smoking, diabetes, or hypertension.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/30646252/',
  },
  bp: {
    id: 'bp',
    short: '2017 ACC/AHA blood pressure guideline',
    text: 'Whelton PK et al. 2017 ACC/AHA Guideline for the Prevention, Detection, Evaluation, and Management of High Blood Pressure in Adults. Hypertension 2018;71:e13–e115. Normal <120/80; elevated 120–129/<80; stage 1 130–139/80–89; stage 2 ≥140/90 mmHg.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/29133356/',
  },
  glucose: {
    id: 'glucose',
    short: 'ADA Standards of Care 2024',
    text: 'American Diabetes Association Professional Practice Committee. Standards of Care in Diabetes–2024. Diabetes Care 2024;47(Suppl 1). CGM targets: time in range 70–180 mg/dL >70%, <70 mg/dL <4%, <54 mg/dL <1%.',
    url: 'https://diabetesjournals.org/care/issue/47/Supplement_1',
  },
  afib: {
    id: 'afib',
    short: 'Apple Heart Study, Perez et al. NEJM 2019',
    text: 'Perez MV et al. Large-Scale Assessment of a Smartwatch to Identify Atrial Fibrillation. N Engl J Med 2019;381:1909–1917.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/31722151/',
  },
  sanf: {
    id: 'sanf',
    short: 'Apple sleep apnea feature (2024)',
    text: 'Apple. Estimating Breathing Disturbances and Sleep Apnea Risk from Apple Watch (September 2024). Breathing Disturbances are reported in events/hour; Apple checks 30-day windows with ≥10 nights and flags when ≥50% of nights are elevated. Breathing Disturbances are not equivalent to a clinical AHI.',
    url: 'https://www.apple.com/health/pdf/sleep-apnea/Sleep_Apnea_Notifications_on_Apple_Watch_September_2024.pdf',
  },
  osa: {
    id: 'osa',
    short: 'AASM adult OSA guideline',
    text: 'Epstein LJ et al. Clinical guideline for the evaluation, management and long-term care of obstructive sleep apnea in adults. J Clin Sleep Med 2009;5(3):263–276. Moderate-to-severe OSA (AHI ≥15) warrants treatment.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/19960649/',
  },
  hrr: {
    id: 'hrr',
    short: 'Cole et al., NEJM 1999',
    text: 'Cole CR et al. Heart-rate recovery immediately after exercise as a predictor of mortality. N Engl J Med 1999;341:1351–1357. A 1-minute heart-rate recovery of ≤12 beats was associated with increased mortality.',
    url: 'https://pubmed.ncbi.nlm.nih.gov/10536127/',
  },
  hearing: {
    id: 'hearing',
    short: 'WHO safe listening',
    text: 'World Health Organization. Make Listening Safe / WHO-ITU H.870 safe listening standard: keep sound exposure below 80 dB for no more than 40 hours per week.',
    url: 'https://www.who.int/activities/making-listening-safe',
  },
  walking: {
    id: 'walking',
    short: 'Apple Walking Steadiness',
    text: 'Apple Support. Track your walking steadiness with iPhone: Walking Steadiness uses iPhone motion sensors to estimate fall risk — OK (≥50%), Low (25–49%), Very Low (<25%).',
    url: 'https://support.apple.com/en-us/HT212303',
  },
  temp: {
    id: 'temp',
    short: 'Apple wrist temperature',
    text: 'Apple Support. Track your nightly wrist temperature with Apple Watch: Sleeping Wrist Temperature tracks night-to-night deviations from your baseline; sustained deviations can reflect illness, alcohol, travel or cycle phase.',
    url: 'https://support.apple.com/en-us/HT213435',
  },
  stepsurge: {
    id: 'stepsurge',
    short: 'Physical Activity Guidelines for Americans, 2nd ed. (2018)',
    text: 'US Department of Health and Human Services. Physical Activity Guidelines for Americans, 2nd edition (2018): move more and sit less; some activity is better than none; 150–300 min moderate activity + 2 days muscle strengthening per week.',
    url: 'https://health.gov/our-work/nutrition-physical-activity/physical-activity-guidelines',
  },
};

export const refLabel = (id: string) => REFS[id]?.short ?? id;
