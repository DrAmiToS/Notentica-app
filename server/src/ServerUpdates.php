<?php
declare(strict_types=1);
namespace Notentica;

/** Signed, schema-compatible releases; code directories are immutable after staging. */
final class ServerUpdates {
    private const RELEASES='https://api.github.com/repos/DrAmiToS/Notentica-app/releases?per_page=100';
    private const MAX=36*1024*1024;
    private string $root;
    public function __construct(private Runtime $runtime,private Database $db) {
        $deployment=is_file(dirname(__DIR__).'/deployment.json')?json_decode(file_get_contents(dirname(__DIR__).'/deployment.json'),true):null;
        $this->root=$deployment['root']??'';
    }
    public function status(): array {
        $state=$this->runtime->read('server-update')??[];
        $key=$this->runtime->read('update-trust');
        return ['current'=>Runtime::VERSION,'enabled'=>$this->root!==''&&is_link($this->root.'/public')&&is_writable($this->root)&&is_writable($this->root.'/releases'),
            'trusted'=>isset($key['publicKey']),'phase'=>$state['phase']??'idle','version'=>$state['release']['version']??null,'notes'=>$state['release']['notes']??'',
            'backup'=>$state['backup']??null,'checked'=>$state['checked']??null];
    }
    private function fetch(string $url,int $max,?string $destination=null): string {
        if(!extension_loaded('curl'))throw new Problem('Для обновления требуется PHP curl.',503);
        $result='';$count=0;$f=$destination?fopen($destination,'xb'):null;
        if($destination&& !$f)throw new Problem('Не удалось создать файл обновления.',503);
        if($destination)chmod($destination,0600);
        $c=curl_init($url);
        curl_setopt_array($c,[CURLOPT_FOLLOWLOCATION=>true,CURLOPT_MAXREDIRS=>5,CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,CURLOPT_REDIR_PROTOCOLS=>CURLPROTO_HTTPS,CURLOPT_CONNECTTIMEOUT=>10,CURLOPT_TIMEOUT=>90,CURLOPT_USERAGENT=>'Notentica-Web/'.Runtime::VERSION,CURLOPT_SSL_VERIFYPEER=>true,CURLOPT_SSL_VERIFYHOST=>2,
            CURLOPT_WRITEFUNCTION=>function($c,$chunk)use(&$result,&$count,$max,$f){$count+=strlen($chunk);if($count>$max)return 0;if($f)return fwrite($f,$chunk);$result.=$chunk;return strlen($chunk);}]);
        try{$ok=curl_exec($c);$status=curl_getinfo($c,CURLINFO_RESPONSE_CODE);if($status===404)throw new Problem('Серверный выпуск пока не опубликован.',404);if(!$ok||$status!==200)throw new Problem('Не удалось скачать обновление. Проверьте доступ сервера к GitHub и повторите.',502);if($f&&(!fflush($f)||!fsync($f)))throw new Problem('Не удалось сохранить пакет.',503);return $result;}
        finally{curl_close($c);if($f)fclose($f);}
    }
    public function verify(string $envelope): array {
        if(!extension_loaded('sodium'))throw new Problem('Для проверки выпуска требуется PHP sodium.',503);
        $trust=$this->runtime->read('update-trust');if(!$trust)throw new Problem('Ключ серверных выпусков ещё не настроен оператором хостинга.',409);
        try{$e=json_decode($envelope,true,8,JSON_THROW_ON_ERROR);$payload=base64_decode($e['payload'],true);$sig=base64_decode($e['signature'],true);$key=base64_decode($trust['publicKey'],true);
            if(!is_string($payload)||strlen($payload)>65536||strlen($sig)!==SODIUM_CRYPTO_SIGN_BYTES||strlen($key)!==SODIUM_CRYPTO_SIGN_PUBLICKEYBYTES||!sodium_crypto_sign_verify_detached($sig,$payload,$key))throw new \Exception();
            $m=json_decode($payload,true,16,JSON_THROW_ON_ERROR);
        }catch(\Throwable){throw new Problem('Подпись описания выпуска не прошла проверку.',400);}
        if(($m['format']??'')!=='notentica-web-update'||!is_string($m['version']??null)||!preg_match('/\A[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?\z/',$m['version'])||($m['schema']??0)!==1||($m['php']??0)!==80400||!is_int($m['size']??null)||$m['size']<1||$m['size']>self::MAX||!preg_match('/\A[a-f0-9]{64}\z/',$m['sha256']??'')||!is_string($m['notes']??null)||strlen($m['notes'])>48000)throw new Problem('Формат или требования серверного выпуска не поддерживаются.');
        if(!preg_match('~\Ahttps://github\.com/DrAmiToS/Notentica-app/releases/download/[a-zA-Z0-9._-]+/Notentica-web\.zip\z~',$m['url']??''))throw new Problem('Недопустимый адрес пакета.');
        return $m;
    }
    public static function latestTag(array $releases):string{
        $version=null;
        foreach($releases as $release){
            if(($release['draft']??true)||($release['prerelease']??true))continue;
            if(!preg_match('/^v(\d+\.\d+\.\d+)$/D',$release['tag_name']??'',$match))continue;
            $files=array_column($release['assets']??[],'name');
            if(array_diff(['Notentica-web-update.json','Notentica-web.zip'],$files))continue;
            if($version===null||version_compare($match[1],$version,'>'))$version=$match[1];
        }
        if(!$version)throw new Problem('Серверный выпуск пока не опубликован.',404);
        return 'v'.$version;
    }
    public function daily():void{
        $status=$this->status();
        if(!$status['trusted']||!$status['enabled']||in_array($status['phase'],['ready','applying'],true))return;
        if(($this->runtime->read('update-poll')['time']??0)>time()-86400)return;
        $this->runtime->write('update-poll',['time'=>time()]);
        try{$this->check();}catch(\Throwable $e){
            $this->runtime->write('update-poll',['time'=>time(),'failed'=>true]);
            error_log('Notentica: GitHub check failed ('.get_class($e).')');
        }
    }
    public function check(): array {
        $s=$this->runtime->read('server-update')??[];
        if(in_array($s['phase']??'',['ready','applying'],true))return $this->status();
        $tag=self::latestTag(json_decode($this->fetch(self::RELEASES,8*1024*1024),true,32,JSON_THROW_ON_ERROR));
        $base='https://github.com/DrAmiToS/Notentica-app/releases/download/'.$tag.'/';
        $envelope=$this->fetch($base.'Notentica-web-update.json',100000);$m=$this->verify($envelope);
        if($m['url']!==$base.'Notentica-web.zip'||$tag!=='v'.$m['version'])throw new Problem('Описание не соответствует выпуску.');
        $this->runtime->write('server-update',['phase'=>version_compare($m['version'],Runtime::VERSION,'>')?'available':'current','release'=>$m,'envelope'=>$envelope,'checked'=>gmdate('c')]);return $this->status();
    }
    private function package(string $zip,array $m): string {
        if(filesize($zip)!==$m['size']||!hash_equals($m['sha256'],hash_file('sha256',$zip)))throw new Problem('Размер или контрольная сумма пакета не совпадают.');
        $id='v'.$m['version'].'-'.substr($m['sha256'],0,12);$final=$this->root.'/releases/'.$id;
        $stage=$this->root.'/releases/.stage-'.bin2hex(random_bytes(12));
        $z=new \ZipArchive();if($z->open($zip,\ZipArchive::CHECKCONS)!==true)throw new Problem('Повреждён ZIP обновления.');
        try{
            $total=0;$seen=[];if($z->numFiles>5000)throw new Problem('Слишком много файлов обновления.');
            for($i=0;$i<$z->numFiles;$i++){
                $st=$z->statIndex($i);$name=$st['name'];$parts=explode('/',$name);
                if(isset($seen[$name])||!preg_match('~\A(?:public|src|bin)/[a-zA-Z0-9_./-]+\z|\A(?:LICENSE|README\.md)\z~',$name)||in_array('..',$parts,true)||in_array('.',$parts,true)||in_array('',$parts,true)||str_contains($name,'//'))throw new Problem('Недопустимый путь в пакете.');
                $seen[$name]=true;$total+=$st['size'];if($total>128*1024*1024||$st['size']>36*1024*1024||($st['encryption_method']??0)!==0)throw new Problem('Пакет превышает ограничения.');
                $z->getExternalAttributesIndex($i,$os,$attr);if($os===\ZipArchive::OPSYS_UNIX&&(($attr>>16)&0170000)!==0&&(($attr>>16)&0170000)!==0100000)throw new Problem('В пакете разрешены только обычные файлы.');
            }
            foreach(['src/Runtime.php','src/bootstrap.php','src/ServerUpdates.php','public/api.php','public/index.php','public/app/index.php'] as $required)if(!isset($seen[$required]))throw new Problem('Неполный серверный пакет.');
            $runtime=$z->getFromName('src/Runtime.php');if(!str_contains($runtime,"public const VERSION = '".$m['version']."';"))throw new Problem('Версия кода не совпадает с описанием.');
            // A crash between publishing the directory and saving the job can be retried.
            if(is_dir($final)){
                $actual=$this->fileHashes($final);$expected=[];
                foreach(array_keys($seen) as $name){$f=$z->getStream($name);if(!$f)throw new Problem('Не удалось проверить пакет.');try{$h=hash_init('sha256');hash_update_stream($h,$f);$expected[$name]=hash_final($h);}finally{fclose($f);}}
                $expected['deployment.json']=hash('sha256',json_encode(['root'=>$this->root],JSON_THROW_ON_ERROR));ksort($expected);
                if($actual!==$expected)throw new Problem('Ранее подготовленный каталог повреждён. Требуется проверка оператором.',409);
                return $id;
            }
            if(disk_free_space($this->root)<$total*2+32*1024*1024)throw new Problem('Недостаточно места для обновления.');
            if(!mkdir($stage,0755))throw new Problem('Не удалось подготовить выпуск.',503);
            foreach(array_keys($seen) as $name){$target=$stage.'/'.$name;if(!is_dir(dirname($target)))mkdir(dirname($target),0755,true);$in=$z->getStream($name);$out=fopen($target,'xb');if(!$in||!$out)throw new Problem('Не удалось распаковать выпуск.',503);try{if(stream_copy_to_stream($in,$out)!==$z->statName($name)['size']||!fflush($out)||!fsync($out))throw new Problem('Не удалось сохранить выпуск.',503);}finally{fclose($in);fclose($out);}chmod($target,0644);}
            if(file_put_contents($stage.'/deployment.json',json_encode(['root'=>$this->root],JSON_THROW_ON_ERROR))===false)throw new Problem('Не удалось сохранить путь установки.',503);chmod($stage.'/deployment.json',0644);
            if(!rename($stage,$final))throw new Problem('Не удалось завершить подготовку выпуска.',503);
        }catch(\Throwable $e){if(is_dir($stage))self::remove($stage);throw $e;}finally{$z->close();}
        return $id;
    }
    public static function remove(string $dir): void {
        foreach(new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($dir,\FilesystemIterator::SKIP_DOTS),\RecursiveIteratorIterator::CHILD_FIRST) as $f){if($f->isDir()&&!$f->isLink())rmdir($f->getPathname());else unlink($f->getPathname());}rmdir($dir);
    }
    /** CLI tests can provide a locally signed artifact; HTTP never accepts a path or key. */
    public function stage(string $envelope,string $zip): array {
        $m=$this->verify($envelope);if(!version_compare($m['version'],Runtime::VERSION,'>'))throw new Problem('Этот выпуск не новее установленного.',409);
        if(!$this->status()['enabled'])throw new Problem('Автоматическое переключение не настроено. Нужна подготовка оператором хостинга.',409);
        $id=$this->package($zip,$m);
        $this->runtime->write('server-update',['phase'=>'ready','release'=>$m,'envelope'=>$envelope,'directory'=>$id,'files'=>$this->fileHashes($this->root.'/releases/'.$id),'checked'=>gmdate('c')]);return $this->status();
    }
    private function fileHashes(string $dir): array {
        $hashes=[];
        foreach(new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($dir,\FilesystemIterator::SKIP_DOTS)) as $f){
            if($f->isLink())throw new Problem('Подготовленный выпуск содержит ссылку.');
            if($f->isFile())$hashes[substr($f->getPathname(),strlen($dir)+1)]=hash_file('sha256',$f->getPathname());
        }
        ksort($hashes);return $hashes;
    }
    public function prepare(string $version): array {
        $s=$this->runtime->read('server-update');if(!$s||($s['release']['version']??'')!==$version)throw new Problem('Повторите проверку выпуска.',409);
        if(in_array($s['phase']??'',['ready','applying'],true))return $this->status();
        $m=$this->verify($s['envelope']);$path=$this->runtime->data.'/update-'.bin2hex(random_bytes(8)).'.zip';
        try{$this->fetch($m['url'],self::MAX,$path);return $this->stage($s['envelope'],$path);}finally{if(is_file($path))unlink($path);}
    }
    private function fullBackup(): string {
        return (new ServerDatabase($this->runtime,$this->db))->save('safety');
    }
    public function apply(string $version,Auth $auth,string $password): array {
        nt_exclusive(); // Wait for in-flight operations, including maintenance; then recheck authority.
        $actor=$auth->confirmPassword($this->db,$password);(new Accounts($this->runtime,$this->db))->admin($actor);
        $s=$this->runtime->read('server-update');if(!$s||$s['release']['version']!==$version||!in_array($s['phase'],['ready','applying'],true))throw new Problem('Сначала скачайте и проверьте выпуск.',409);
        $m=$this->verify($s['envelope']);$id=$s['directory'];
        if($id!=='v'.$m['version'].'-'.substr($m['sha256'],0,12)||!is_dir($this->root.'/releases/'.$id))throw new Problem('Подготовленный выпуск не найден.',409);
        if(($s['files']??[])!==$this->fileHashes($this->root.'/releases/'.$id))throw new Problem('Подготовленные файлы изменились. Обновление отменено.',409);
        if(!$this->status()['enabled'])throw new Problem('Нет прав на переключение выпуска.',409);
        // Version 1 accepts only schema 1: a code rollback never needs to undo a DB migration.
        $s['backup']=$this->fullBackup();$s['previous']??=readlink($this->root.'/public');$s['phase']='applying';$this->runtime->write('server-update',$s);
        $target='releases/'.$id.'/public';$temp=$this->root.'/.public-'.bin2hex(random_bytes(8));
        try{if(!symlink($target,$temp)||!rename($temp,$this->root.'/public'))throw new Problem('Не удалось переключить выпуск. Предыдущий код сохранён.',503);}
        finally{if(is_link($temp))unlink($temp);}
        // If this write fails the next request can recognize the switched target and finish.
        $s['phase']='complete';$this->runtime->write('server-update',$s);clearstatcache(true);if(function_exists('opcache_reset'))opcache_reset();return ['updated'=>true,'version'=>$version,'backup'=>$s['backup']];
    }
    public function reconcile(): void {
        $s=$this->runtime->read('server-update');if($this->root!==''&&($s['phase']??'')==='applying'&&readlink($this->root.'/public')==='releases/'.$s['directory'].'/public'){$s['phase']='complete';$this->runtime->write('server-update',$s);}
    }
}
