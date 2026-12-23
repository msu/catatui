import 'package:catai/config.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('visibleModels hides the alias names and the embedding models', () {
    expect(visibleModels(['Qwen3.8-27B', 'opus', 'claude-sonnet', 'nomic-embed-text', 'gpt-oss:120b']), ['Qwen3.8-27B', 'gpt-oss:120b']);
  });

  test('pickModel: the saved model, then the preferred models, then the first', () {
    const ids = ['llama3.1:8b', 'gpt-oss:120b', 'Qwen3.9-27B'];
    expect(pickModel(ids, 'llama3.1:8b'), 'llama3.1:8b');
    expect(pickModel(ids, 'gone'), 'gpt-oss:120b');
    expect(pickModel(['llama3.1:8b', 'Qwen3.9-27B'], null), 'Qwen3.9-27B');
    expect(pickModel(['llama3.1:8b', 'gpt-oss:120b'], null), 'gpt-oss:120b');
    expect(pickModel(['llama3.1:8b'], null), 'llama3.1:8b');
    expect(pickModel([], null), isNull);
    // The aliases of MindRouter come first.
    expect(pickModel(['Qwen3.8-27B', 'gemma-moe-latest', 'gpt-latest'], null), 'gpt-latest');
  });

  test('menuOrder: preferred models, then the others, then the specialist models', () {
    expect(menuOrder(['Goedel-Prover-V2', 'codegemma:7b', 'llama3.1:8b', 'gpt-oss:120b', 'medgemma:4b', 'mistral-small:24b', 'Qwen3.8-27B']), [
      'gpt-oss:120b',
      'Qwen3.8-27B',
      'llama3.1:8b',
      'mistral-small:24b',
      'Goedel-Prover-V2',
      'codegemma:7b',
      'medgemma:4b',
    ]);
    expect(modelName('Qwen3.8-27B'), 'Qwen 3.8');
    expect(modelName('gpt-latest'), 'GPT (latest)');
    expect(modelName('new-model:1b'), 'new-model:1b');
    // A new model with no name in the app: no organisation and no file format in the menu.
    expect(modelName('Qwen/Qwen3.8-Flash-Next-FP8'), 'Qwen3.8-Flash-Next');
    expect(modelName('org/Some-Model-AWQ-4bit'), 'Some-Model');
    expect(modelName('/'), '/');
  });

  test('modelNote is the note for the student: no developer words', () {
    expect(modelNote('gpt-latest'), contains('Recommended'));
    expect(modelNote('Qwen3.8-27B'), contains('thinking'));
    expect(modelNote('muse-glimmer-30b'), 'Very slow.');
    expect(modelNote('nimble:9b'), isNull);
    expect(modelNote('a-new-model'), isNull);
  });
}
