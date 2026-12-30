<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
require dirname(__DIR__).'/src/bootstrap.php';
use Notentica\{Runtime,Auth,ServerUpdates};
// One-time operation by the host operator. No web request can enable code writes or change trust.
try{
 $root=dirname(__DIR__);$r=new Runtime();nt_exclusive();
 if(is_link($root.'/public')){echo "Переключение выпусков уже настроено.\n";exit;}
 if(realpath($r->data)!==realpath($root.'/var'))throw new RuntimeException('Use the standard private var layout for managed updates.');
 if(!$r->read('update-trust')){
  $public=trim(file_get_contents($root.'/src/update-public-key.txt'));
  if(strlen(base64_decode($public,true)?:'')!==SODIUM_CRYPTO_SIGN_PUBLICKEYBYTES)throw new RuntimeException('Invalid server public key');
  $r->write('update-trust',['publicKey'=>$public]);
 }
 if(!is_dir($root.'/releases'))mkdir($root.'/releases',0755);
 $id='initial-'.gmdate('YmdHis');$dest=$root.'/releases/'.$id;mkdir($dest,0755);
 foreach(['src','public','bin'] as $name){
  mkdir($dest.'/'.$name,0755);
  foreach(new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root.'/'.$name,FilesystemIterator::SKIP_DOTS),RecursiveIteratorIterator::SELF_FIRST) as $f){
   if($f->isLink())throw new RuntimeException('Symlinks in source package are not allowed.');
   $to=$dest.substr($f->getPathname(),strlen($root));if($f->isDir())mkdir($to,0755);else{if(!copy($f->getPathname(),$to))throw new RuntimeException('Copy failed');chmod($to,0644);}
  }
 }
 foreach(['LICENSE','README.md'] as $name)copy($root.'/'.$name,$dest.'/'.$name);
 file_put_contents($dest.'/deployment.json',json_encode(['root'=>$root],JSON_THROW_ON_ERROR));
 $link=$root.'/.public-switch';if(!symlink('releases/'.$id.'/public',$link))throw new RuntimeException('Symlink unavailable');
 if(!rename($root.'/public',$root.'/public-before-managed'))throw new RuntimeException('Cannot move initial public directory');
 if(!rename($link,$root.'/public')){rename($root.'/public-before-managed',$root.'/public');throw new RuntimeException('Cannot activate managed public directory');}
 echo "Переключение выпусков подготовлено. Оператор должен разрешить пользователю PHP запись в корень установки и releases, сохранив var закрытым.\n";
}catch(Throwable $e){fwrite(STDERR,$e->getMessage()."\n");exit(1);}
