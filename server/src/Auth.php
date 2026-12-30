<?php
declare(strict_types=1);
namespace Notentica;
final class Auth {
    public function __construct(private Runtime $runtime) {}
    public function database(): Database {
        $config=$this->runtime->read('config');
        if (!$config) throw new Problem('Сначала завершите установку.',409);
        $db=new Database($config['database'],$this->runtime);$db->verifyInstance($config['instance']);return $db;
    }
    public function owner(Database $db,bool $allowPending=false): array {
        $id=$_SESSION['user']??0;
        $row=$db->query('SELECT * FROM nt_users WHERE id=?',[$id])->fetch();
        if (!$row || (new Accounts($this->runtime,$db))->profile($row)['disabled'] || $row['auth_epoch']!==($_SESSION['epoch']??null) || time()-($_SESSION['last_activity']??0)>3600) {
            unset($_SESSION['user'],$_SESSION['epoch']);throw new Problem('Сеанс завершён. Войдите снова; несохранённый текст остаётся в открытом редакторе.',401);
        }
        $generation=$db->query("SELECT value FROM nt_meta WHERE name='session-generation'")->fetchColumn()?:'';
        if(($_SESSION['generation']??'')!==$generation)throw new Problem('Войдите заново.',401);
        $device=$_SESSION['device']??null;
        $key='sess:'.$id.':'.($device??'');
        if($device&&!Policy::get($db,$key))throw new Problem('Сеанс завершён.',401);
        if(!$device||($_SESSION['heartbeat']??0)<time()-60||($_SESSION['device_epoch']??0)!==$row['auth_epoch']){
            $_SESSION['device']??=bin2hex(random_bytes(12));
            $_SESSION['heartbeat']=time();$_SESSION['device_epoch']=$row['auth_epoch'];
            $info=['time'=>time(),'epoch'=>$row['auth_epoch'],'agent'=>mb_scrub(substr($_SERVER['HTTP_USER_AGENT']??'Браузер',0,160))];
            if($device)$db->query('UPDATE nt_meta SET value=? WHERE name=?',[json_encode($info,JSON_THROW_ON_ERROR),$key]);
            else Policy::put($db,'sess:'.$id.':'.$_SESSION['device'],$info);
        }
        if(!$allowPending&&($row['recovery_hash']===''||isset($_SESSION['recovery_pending'])))throw new Problem('Подтвердите сохранение кода восстановления.',403);
        $_SESSION['last_activity']=time();return $row;
    }
    private function session(array $user): void {
        session_regenerate_id(true);
        $_SESSION=['generation'=>$this->database()->query("SELECT value FROM nt_meta WHERE name='session-generation'")->fetchColumn()?:'','csrf'=>bin2hex(random_bytes(32)),'user'=>$user['id'],'epoch'=>$user['auth_epoch'],'last_activity'=>time()];
    }
    public function unlock(string $code): void {
        if ($this->runtime->installation()['installed']) throw new Problem('Установка уже завершена.',409);
        $state=$this->runtime->read('installation');
        if (!hash_equals(Runtime::codeHash($state['code']),Runtime::codeHash($code))) throw new Problem('Неверный код допуска.',403);
        session_regenerate_id(true);
        $_SESSION['setup']=$state['instance'];$_SESSION['setup_until']=time()+900;
    }
    public function install(array $input): array {
        return $this->runtime->locked('installation',function()use($input){
            $state=$this->runtime->read('installation');
            if ($this->runtime->read('config') || !$state || $state['phase']!=='new') throw new Problem('Установка уже начата или завершена.',409);
            if (($_SESSION['setup']??null)!==$state['instance'] || ($_SESSION['setup_until']??0)<time()) throw new Problem('Сначала введите код допуска.',403);
            $login=trim($input['login']??'');
            if (!preg_match('/\A[a-zA-Z0-9._@-]{3,100}\z/',$login)) throw new Problem('Логин: от 3 до 100 латинских букв, цифр или . _ @ -');
            $password=Runtime::password($input['password']??'');
            $settings=$input['database']??[];
            if (!is_array($settings)) throw new Problem('Некорректные параметры базы.');
            // No arbitrary SQLite path or DSN from HTTP.
            $settings=($settings['driver']??'')==='sqlite'?['driver'=>'sqlite']:array_intersect_key($settings,array_flip(['driver','host','port','database','username','password']));
            $db=new Database($settings,$this->runtime);
            $state['phase']='installing';$this->runtime->write('installation',$state);
            $db->initialize($state['instance']);
            $recovery=Runtime::code();
            $db->transaction(function()use($db,$login,$password,$recovery){
                $db->query('INSERT INTO nt_users(login,password_hash,recovery_hash) VALUES (?,?,?)',[$login,$password,Runtime::codeHash($recovery)]);
                $id=(int)$db->pdo->lastInsertId();
                $db->query('INSERT INTO nt_folders(user_id,uuid,name) VALUES (?,?,?)',[$id,bin2hex(random_bytes(16)),'Мои заметки']);
            });
            $this->runtime->write('config',['instance'=>$state['instance'],'database'=>$settings]);
            $this->runtime->write('installation',['phase'=>'installed','instance'=>$state['instance']]);
            $this->session($db->query('SELECT * FROM nt_users WHERE login=?',[$login])->fetch());
            // Retained only in the private session until acknowledged, so a lost response
            // does not lose the only copy. No recovery plaintext in the user table.
            $_SESSION['recovery_pending']=$recovery;
            return ['csrf'=>$_SESSION['csrf'],'recovery'=>$recovery];
        });
    }
    public function login(string $login,string $password): array {
        $db=$this->database();$user=$db->query('SELECT * FROM nt_users WHERE login=?',[$login])->fetch();
        if (!$user || (new Accounts($this->runtime,$db))->profile($user)['disabled'] || strlen($password)>1024 || !password_verify($password,$user['password_hash'])) throw new Problem('Неверный логин или пароль.',403);
        $this->session($user);
        // Until acknowledged the code exists only in this user's private session.
        if($user['recovery_hash']==='')$_SESSION['recovery_pending']=Runtime::code();
        return ['csrf'=>$_SESSION['csrf']];
    }
    public function acknowledge(Database $db): void {
        $this->runtime->locked('accounts',function()use($db){
            $user=$this->owner($db,true);
            if($user['recovery_hash']===''){
                if(empty($_SESSION['recovery_pending']))throw new Problem('Войдите заново.',401);
                $q=$db->query('UPDATE nt_users SET recovery_hash=?,auth_epoch=auth_epoch+1 WHERE id=? AND auth_epoch=? AND recovery_hash=?',
                    [Runtime::codeHash($_SESSION['recovery_pending']),$user['id'],$user['auth_epoch'],'']);
                if($q->rowCount()!==1)throw new Problem('Повторите вход.',409);
                $_SESSION['epoch']++;
            }
            unset($_SESSION['recovery_pending']);
        });
    }
    public function recover(string $login,string $code,string $password): array {
        $db=$this->database();$next=Runtime::code();
        $user=$db->transaction(function()use($db,$login,$code,$password,$next){
            $user=$db->query('SELECT * FROM nt_users WHERE login=?',[$login])->fetch();
            if (!$user || (new Accounts($this->runtime,$db))->profile($user)['disabled'] || !hash_equals($user['recovery_hash'],Runtime::codeHash($code))) throw new Problem('Неверный логин или код восстановления.',403);
            $hash=Runtime::password($password);
            $q=$db->query('UPDATE nt_users SET password_hash=?,recovery_hash=?,auth_epoch=auth_epoch+1 WHERE id=? AND recovery_hash=?',[$hash,Runtime::codeHash($next),$user['id'],$user['recovery_hash']]);
            if ($q->rowCount()!==1) throw new Problem('Код уже использован.',409);
            return $db->query('SELECT * FROM nt_users WHERE id=?',[$user['id']])->fetch();
        });
        $this->session($user);$_SESSION['recovery_pending']=$next;
        return ['csrf'=>$_SESSION['csrf'],'recovery'=>$next];
    }
    public function confirmPassword(Database $db,string $password): array {
        $user=$this->owner($db);
        if (strlen($password)>1024 || !password_verify($password,$user['password_hash'])) throw new Problem('Неверный пароль администратора.',403);
        return $user;
    }
}
