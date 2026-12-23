// The folder for the chats, the unsent text and the logs.
//
// Android: the documents folder. The manifest keeps the whole app out of every backup.
// iOS: the folder "private" in the documents folder, with the mark that keeps it out of the iCloud and computer
// backups. The mark is on a folder that the app never deletes: ChatStore.clear deletes the folder of the chats, and
// a mark on that folder would go with it. See src/md/features/mobile.md.

import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

const privateFilesChannel = MethodChannel('catai/private_files');

const _names = ['chats', 'problems.json', 'requests.json'];

class PrivateFiles {
  PrivateFiles._(this.documents, this.folder, this.excluded);
  final Directory documents;
  final Directory folder;
  // False: iOS did not set the mark, so the files can be in a backup.
  final bool excluded;

  // The place of a file or folder. A version before this one had them in the documents folder: what could not be
  // moved stays in use there, so that no chat is lost.
  String path(String name) {
    final old = '${documents.path}/$name';
    final now = '${folder.path}/$name';
    return folder.path != documents.path && !_exists(now) && _exists(old) ? old : now;
  }

  static bool _exists(String path) => FileSystemEntity.typeSync(path) != FileSystemEntityType.notFound;

  static Future<PrivateFiles> open(Directory documents) async {
    if (defaultTargetPlatform != TargetPlatform.iOS) return PrivateFiles._(documents, documents, true);
    final folder = Directory('${documents.path}/private');
    try {
      await folder.create(recursive: true);
    } catch (_) {
      return PrivateFiles._(documents, documents, false);
    }
    var excluded = false;
    try {
      excluded = await privateFilesChannel.invokeMethod<bool>('excludeFromBackup', folder.path).timeout(const Duration(seconds: 5)) ?? false;
    } catch (_) {}
    for (final name in _names) {
      final old = '${documents.path}/$name';
      final now = '${folder.path}/$name';
      if (!_exists(old) || _exists(now)) continue;
      try {
        await (name == 'chats' ? Directory(old).rename(now) : File(old).rename(now));
      } catch (_) {
        // path() gives the old place.
      }
    }
    return PrivateFiles._(documents, folder, excluded);
  }
}
