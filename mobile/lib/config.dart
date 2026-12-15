// CatChat endpoints and defaults. This is a copy of src/catchat/config.ts. Change the two files together.

const catchatApi = 'https://catchat-api.msu.montana.edu';
const catchatAccess = 'https://catchat-access.msu.montana.edu';

// The key name for SSO sign-in. CatChat names the key <username>_catai-mobile.
const clientName = 'catai-mobile';

// The redirect address for App Connect. No server listens there: the web view stops at this address.
const redirectUri = 'http://127.0.0.1:53682/callback';

// A key is valid for 180 days (the catchat-access maximum).
const keyLifetime = Duration(days: 180);
// The chat screen shows a warning when the key expires in this time or less.
const expiryWarning = Duration(days: 14);

// Demo mode: the demo with mock data. A build setting: --dart-define=CATAI_DEMO=true. See src/md/features/mobile.md.
const demoBuild = bool.fromEnvironment('CATAI_DEMO');

// The version in pubspec.yaml. A test checks that the two are the same.
const appVersion = '1.0.0+1';

// Where "Report a Problem" sends its email. Empty: the mail app opens with no address, and the student adds one.
const feedbackEmail = '';

// Voice: true means the phone recognizes speech on the phone only. Where it cannot, the voice conversation says so.
// False lets iOS and Android send the sound to Apple or Google when the phone has no speech model of its own.
const voiceOnDeviceOnly = true;

// On 2026-12-21 the CatChat API moves to MindRouter. It has the -newest aliases: UIT points each one at the newest model
// of a family. The old ids are for the API before the move (LiteLLM). Remove them after the move.
const defaultModel = 'qwen-newest';

// The first match in this list becomes the model, if the student did not select one.
final preferredModels = [RegExp(r'^qwen-newest$'), RegExp(r'^gpt-newest$'), RegExp(r'^gemma-newest$'), RegExp(r'^qwen3\.\d+-27b$', caseSensitive: false), RegExp(r'^gpt-oss:120b$'), RegExp(r'^gemma4-31b', caseSensitive: false)];

// Notes shown under the model id in the model menu. Keys are CatChat model ids.
const modelNotes = <String, String>{
  'Qwen3.8-27B': 'Alibaba. General and coding model, with thinking. Recommended.',
  'gpt-oss:120b': 'OpenAI open-weight model, with thinking. Good for coding. Fastest.',
  'gemma4-31B-it': 'Google. General model, long context. Good for coding.',
  'muse-glimmer:30b': 'Unknown Model. Very slow.',
  'nimble:9b': 'Unknown Model.',
  'mistral-small:24b': 'Mistral. General chat model.',
  'llama3.1:8b': 'Meta. Small general model.',
  'codegemma:7b': 'Google. Code completion model.',
  'medgemma:4b': 'Google. Medical model for text and images. Not for coding.',
  'Goedel-Prover-V2': 'Theorem prover (Lean). Not for general use.',
};

// Names for students in the model menu. Keys are CatChat model ids. A model with no name shows its id.
const modelNames = <String, String>{
  'qwen-newest': 'Qwen (newest)',
  'gpt-newest': 'GPT-OSS (newest)',
  'gemma-newest': 'Gemma (newest)',
  'mistral-newest': 'Mistral (newest)',
  'meta-newest': 'Meta (newest)',
  'Qwen3.8-27B': 'Qwen 3.8',
  'gpt-oss:120b': 'GPT-OSS 120B',
  'gemma4-31B-it': 'Gemma 4',
  'muse-glimmer:30b': 'Muse Glimmer',
  'nimble:9b': 'Nimble',
  'mistral-small:24b': 'Mistral Small',
  'llama3.1:8b': 'Llama 3.1',
  'codegemma:7b': 'CodeGemma',
  'medgemma:4b': 'MedGemma',
  'Goedel-Prover-V2': 'Goedel Prover',
};

// The name of a model in the app. A model with no name here (CatChat got a new model) shows its id without the
// parts that say nothing to a student: "Qwen/Qwen3.8-Flash-Next-FP8" is "Qwen3.8-Flash-Next".
String modelName(String id) => modelNames[id] ?? tidyModelId(id);

final _idEnd = RegExp(r'[-_.](FP8|FP16|AWQ|GGUF|GPTQ|BF16|INT[48]|[48]bit|Q[2-8](_[A-Z0-9_]+)?)$', caseSensitive: false);

String tidyModelId(String id) {
  var name = id.contains('/') ? id.substring(id.lastIndexOf('/') + 1) : id;
  for (var i = 0; i < 2; i++) {
    name = name.replaceFirst(_idEnd, '');
  }
  return name.isEmpty ? id : name;
}

// The note of a model for the student. "Unknown Model." is a note for the developers, not for the menu.
String? modelNote(String id) {
  final note = (modelNotes[id] ?? '').replaceFirst('Unknown Model.', '').trim();
  return note.isEmpty ? null : note;
}

// Models for one special task. The model menu shows them last.
final specialistModels = [RegExp('medgemma', caseSensitive: false), RegExp('goedel', caseSensitive: false), RegExp('codegemma', caseSensitive: false)];

// The order of the model menu: the preferred models, then the other models, then the specialist models.
List<String> menuOrder(List<String> ids) {
  int rank(String id) {
    final preferred = preferredModels.indexWhere((re) => re.hasMatch(id));
    if (preferred >= 0) return preferred;
    return specialistModels.any((re) => re.hasMatch(id)) ? preferredModels.length + 1 : preferredModels.length;
  }

  final order = [for (var i = 0; i < ids.length; i++) i]..sort((a, b) => rank(ids[a]) != rank(ids[b]) ? rank(ids[a]).compareTo(rank(ids[b])) : a.compareTo(b));
  return [for (final i in order) ids[i]];
}

// CatChat lists alias names (for example "opus") that are not the real model, and embedding models that cannot chat.
final hiddenModels = [
  RegExp('claude', caseSensitive: false),
  RegExp('opus', caseSensitive: false),
  RegExp('sonnet', caseSensitive: false),
  RegExp('haiku', caseSensitive: false),
  RegExp('embed', caseSensitive: false),
];

// The models that the menu shows.
List<String> visibleModels(Iterable<String> ids) => ids.where((id) => !hiddenModels.any((re) => re.hasMatch(id))).toList();

// The model at the start: the saved model if CatChat still has it, then the first preferred match, then the first model.
String? pickModel(List<String> ids, String? saved) {
  if (ids.isEmpty) return null;
  if (saved != null && ids.contains(saved)) return saved;
  for (final re in preferredModels) {
    for (final id in ids) {
      if (re.hasMatch(id)) return id;
    }
  }
  return ids.first;
}

// The line under the message box. The CatChat page of MSU says that CatChat is experimental and can be inaccurate.
const canBeWrong = 'CatChat can be wrong. Check important facts.';

// The help on the sign-in screen. Each line is a cause that was seen with this app or that IT help pages name.
const signInHelp =
    '• iPhone: turn off iCloud Private Relay for the sign-in (Settings, your name, iCloud, Private Relay).\n'
    '• Turn off a content blocker or an ad blocker for the sign-in.\n'
    '• Off campus: connect to the MSU VPN, then try again.\n'
    '• Check that the date and the time of the phone are correct.\n'
    '• Update the Duo Mobile app, then try again.\n'
    '• Close the sign-in page and start again. A page that stays open for a long time stops.';

// The first words that a new student reads.
const signInIntro =
    'Ask questions and get help with your classes from the AI models that MSU runs. '
    'The sign-in opens the MSU page. At its end, tap "Create key": the key connects this phone to CatChat.';
