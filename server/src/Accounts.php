<?php
declare(strict_types=1);
namespace Notentica;

/** Account metadata is kept in nt_meta; schema 1 remains compatible with backups. */
final class Accounts {
    public function __construct(private Runtime $runtime,private Database $db) {}
    public function profile(array $user): array {
        $raw=$this->db->query('SELECT value FROM nt_meta WHERE name=?',['user:'.$user['id']])->fetchColumn();
        $p=$raw===false?[]:json_decode($raw,true,16,JSON_THROW_ON_ERROR);
        $first=(int)$this->db->query('SELECT MIN(id) FROM nt_users')->fetchColumn();
        return ['id'=>(int)$user['id'],'login'=>$user['login'],'name'=>$p['name']??$user['login'],'role'=>$p['role']??((int)$user['id']===$first?'admin':'user'),'quota'=>(int)($p['quota']??0),'disabled'=>(bool)($p['disabled']??false)];
    }
    public function admin(array $user): void {
        $p=$this->profile($user);if($p['role']!=='admin'||$p['disabled'])throw new Problem('Доступно только администратору.',403);
    }
    private function put(int $id,array $value): void {
        $this->db->query('DELETE FROM nt_meta WHERE name=?',['user:'.$id]);
        $this->db->query('INSERT INTO nt_meta(name,value) VALUES (?,?)',['user:'.$id,json_encode($value,JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE)]);
    }
    private static function text(array $a,string $key,int $max=100): string {
        $s=$a[$key]??'';if(!is_string($s)||!mb_check_encoding($s,'UTF-8')||mb_strlen($s)>$max||preg_match('/[\x00-\x1f]/',$s))throw new Problem('Некорректное поле: '.$key);return in_array($key,['password','newPassword'],true)?$s:trim($s);
    }
    private function bytes(string $path): int {
        $sum=0;if(!is_dir($path))return 0;
        foreach(new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($path,\FilesystemIterator::SKIP_DOTS)) as $f)if($f->isFile()&&!$f->isLink())$sum+=$f->getSize();return $sum;
    }
    public function listing(): array {
        $rows=[];$len=$this->db->driver==='sqlite'?'LENGTH(CAST(%s AS BLOB))':'OCTET_LENGTH(%s)';
        foreach($this->db->query('SELECT id,login FROM nt_users ORDER BY id')->fetchAll() as $user){
            $id=(int)$user['id'];$p=$this->profile($user);
            $p['folders']=(int)$this->db->query('SELECT COUNT(*) FROM nt_folders WHERE user_id=?',[$id])->fetchColumn();
            $p['notes']=(int)$this->db->query('SELECT COUNT(*) FROM nt_notes WHERE user_id=? AND deleted=0',[$id])->fetchColumn();
            $p['trash']=(int)$this->db->query('SELECT COUNT(*) FROM nt_notes WHERE user_id=? AND deleted=1',[$id])->fetchColumn();
            $expr=implode('+',array_map(fn($c)=>sprintf($len,$c),['title','html','original_html','plain_text']));
            $p['dataBytes']=(int)$this->db->query("SELECT COALESCE(SUM($expr),0) FROM nt_notes WHERE user_id=?",[$id])->fetchColumn();
            $expr=sprintf($len,'title').'+'.sprintf($len,'html');
            $p['historyBytes']=(int)$this->db->query("SELECT COALESCE(SUM($expr),0) FROM nt_revisions WHERE user_id=?",[$id])->fetchColumn();
            $gen=$this->db->query("SELECT value FROM nt_meta WHERE name='session-generation'")->fetchColumn();
            $scope=($gen?$gen.'-':'').$id;
            $p['backupBytes']=$this->bytes($this->runtime->data.'/backups/'.$scope);
            $p['temporaryBytes']=$this->bytes($this->runtime->data.'/jobs/'.$scope);$rows[]=$p;
        }
        return $rows;
    }
    public function call(string $command,array $args,Auth $auth): mixed {
        return $this->runtime->locked('accounts',function()use($command,$args,$auth){
            $actor=$auth->owner($this->db);
            if($command==='profile_get')return $this->profile($actor);
            if(str_starts_with($command,'admin_'))$this->admin($actor);
            if($command==='admin_users')return $this->listing();
            $this->runtime->throttle('account-confirm',$_SERVER['REMOTE_ADDR']??'cli');
            $auth->confirmPassword($this->db,self::text($args,'password',1024));
            $this->runtime->clearThrottle('account-confirm',$_SERVER['REMOTE_ADDR']??'cli');
            if($command==='profile_save'){
                $p=$this->profile($actor);if(array_key_exists('name',$args))$p['name']=self::text($args,'name')?:$actor['login'];
                $new=self::text($args,'newPassword',1024);$hash=$new!==''?Runtime::password($new):null;
                $this->runtime->locked('owner-'.$actor['id'],function()use($p,$hash,$actor){$this->db->transaction(function()use($p,$hash,$actor){
                    $this->put((int)$actor['id'],$p);
                    if($hash)$this->db->query('UPDATE nt_users SET password_hash=?,auth_epoch=auth_epoch+1 WHERE id=?',[$hash,$actor['id']]);
                });});
                if($hash){session_regenerate_id(true);$_SESSION['epoch']=(int)$actor['auth_epoch']+1;}
                return $p;
            }
            if(!in_array($command,['admin_create_user','admin_save_user'],true))throw new Problem('Неизвестная операция.');
            $login=self::text($args,'login');if(!preg_match('/\A[a-zA-Z0-9._@-]{3,100}\z/',$login))throw new Problem('Логин: от 3 до 100 латинских букв, цифр или . _ @ -');
            $role=$args['role']??'user';if(!in_array($role,['admin','user'],true)||!is_bool($args['disabled']??false))throw new Problem('Некорректная роль или состояние.');
            $quota=$args['quota']??0;
            if(!is_int($quota)||$quota<0||$quota>10000000)throw new Problem('Недопустимая квота.');
            $disabled=$args['disabled']??false;$name=self::text($args,'name')?:$login;
            $new=self::text($args,'newPassword',1024);$create=$command==='admin_create_user';
            $hash=($create||$new!=='')?Runtime::password($new):null;
            $id=$create?0:($args['id']??0);if(!is_int($id)||(!$create&&$id<1))throw new Problem('Некорректный пользователь.');
            if($id===(int)$actor['id'])throw new Problem('Своё имя и пароль меняйте в разделе «Профиль». Собственную роль и блокировку здесь менять нельзя.');
            return $this->runtime->locked('owner-'.$id,function()use($id,$create,$login,$name,$role,$disabled,$hash,$quota){
                return $this->db->transaction(function()use($id,$create,$login,$name,$role,$disabled,$hash,$quota){
                    if($this->db->query('SELECT id FROM nt_users WHERE login=? AND id<>?',[$login,$id])->fetchColumn()!==false)throw new Problem('Этот логин уже занят.',409);
                    if($create){
                        if((int)$this->db->query('SELECT COUNT(*) FROM nt_users')->fetchColumn()>=1000)throw new Problem('Лимит сервера — 1000 пользователей.');
                        $this->db->query('INSERT INTO nt_users(login,password_hash,recovery_hash) VALUES (?,?,?)',[$login,$hash,'']);$id=(int)$this->db->pdo->lastInsertId();
                        $this->db->query('INSERT INTO nt_folders(user_id,uuid,name) VALUES (?,?,?)',[$id,bin2hex(random_bytes(16)),'Мои заметки']);
                    }else{
                        if(!$this->db->query('SELECT id FROM nt_users WHERE id=?',[$id])->fetchColumn())throw new Problem('Пользователь не найден.',404);
                        $this->db->query('UPDATE nt_users SET login=?,auth_epoch=auth_epoch+1 WHERE id=?',[$login,$id]);
                        if($hash)$this->db->query('UPDATE nt_users SET password_hash=?,recovery_hash=? WHERE id=?',[$hash,'',$id]);
                    }
                    $p=['name'=>$name,'role'=>$role,'disabled'=>$disabled,'quota'=>$quota];$this->put($id,$p);
                    // No deletion: blocking preserves notes, histories and the last usable administrator.
                    return ['id'=>$id];
                });
            });
        });
    }
}
